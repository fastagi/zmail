package organization

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/router"
	"github.com/fastagi/zmail/api/internal/modules/user"
	"github.com/fastagi/zmail/api/pkg/response"
)

func TestOperatorDirectoryListsEveryOrganizationWithoutMembership(t *testing.T) {
	db := newOrganizationRepositoryTestDB(t)
	repo := NewRepository(db)
	ctx := context.Background()
	ownerID := createOrganizationTestUser(t, db, "owner")
	memberID := createOrganizationTestUser(t, db, "member")
	goneID := createOrganizationTestUser(t, db, "gone")

	acme := &domain.Organization{Name: "Acme 100%", Slug: "acme", CreatedBy: ownerID}
	require.NoError(t, repo.CreateWithOwner(ctx, acme, &domain.OrganizationMembership{UserID: ownerID, Role: domain.OrganizationRoleOwner}))
	globex := &domain.Organization{Name: "Globex_Co", Slug: "globex", CreatedBy: ownerID}
	require.NoError(t, repo.CreateWithOwner(ctx, globex, &domain.OrganizationMembership{UserID: ownerID, Role: domain.OrganizationRoleOwner}))
	for _, userID := range []uint{memberID, goneID} {
		require.NoError(t, db.Create(&OrganizationMembershipPO{
			OrganizationID: acme.ID, UserID: userID, Role: string(domain.OrganizationRoleMember),
		}).Error)
	}
	require.NoError(t, db.Model(&user.UserPO{}).Where("id = ?", goneID).Update("deleted_at", time.Now()).Error)

	t.Run("newest first with member counts that skip deleted accounts", func(t *testing.T) {
		items, total, err := repo.operatorList(ctx, "", 1, 10)
		require.NoError(t, err)
		require.EqualValues(t, 2, total)
		require.Len(t, items, 2)
		assert.Equal(t, globex.ID, items[0].ID)
		assert.EqualValues(t, 1, items[0].MemberCount)
		assert.Equal(t, acme.ID, items[1].ID)
		assert.EqualValues(t, 2, items[1].MemberCount)
		assert.Equal(t, ownerID, items[1].CreatedBy)
	})

	t.Run("search matches name or slug and treats wildcards literally", func(t *testing.T) {
		byName, total, err := repo.operatorList(ctx, "ACME", 1, 10)
		require.NoError(t, err)
		require.EqualValues(t, 1, total)
		assert.Equal(t, acme.ID, byName[0].ID)

		bySlug, _, err := repo.operatorList(ctx, "globex", 1, 10)
		require.NoError(t, err)
		require.Len(t, bySlug, 1)
		assert.Equal(t, globex.ID, bySlug[0].ID)

		for literal, wanted := range map[string]int{"%": 1, "0%": 1, "globex_": 1, "acme_": 0, "a_me": 0} {
			items, _, listErr := repo.operatorList(ctx, literal, 1, 10)
			require.NoError(t, listErr)
			assert.Len(t, items, wanted, literal)
		}
	})

	t.Run("pages and rejects out-of-range paging", func(t *testing.T) {
		items, total, err := repo.operatorList(ctx, "", 2, 1)
		require.NoError(t, err)
		assert.EqualValues(t, 2, total)
		require.Len(t, items, 1)
		assert.Equal(t, acme.ID, items[0].ID)

		_, _, err = repo.operatorList(ctx, "", 1, 101)
		require.ErrorIs(t, err, domain.ErrInvalidInput)
	})

	t.Run("finds one organization or reports not found", func(t *testing.T) {
		found, err := repo.operatorFind(ctx, acme.ID)
		require.NoError(t, err)
		assert.Equal(t, "acme", found.Slug)
		assert.EqualValues(t, 2, found.MemberCount)

		_, err = repo.operatorFind(ctx, acme.ID+1000)
		require.ErrorIs(t, err, domain.ErrOrganizationNotFound)
	})

	t.Run("lists members with email and skips deleted accounts", func(t *testing.T) {
		members, total, err := repo.operatorMembers(ctx, acme.ID, 1, 10)
		require.NoError(t, err)
		require.EqualValues(t, 2, total)
		require.Len(t, members, 2)
		assert.Equal(t, ownerID, members[0].UserID)
		assert.Equal(t, "owner@example.com", members[0].Email)
		assert.Equal(t, domain.OrganizationRoleOwner, members[0].Role)
		assert.Equal(t, memberID, members[1].UserID)
		assert.Equal(t, domain.OrganizationRoleMember, members[1].Role)
	})
}

func TestOperatorHandlerRequireStopsUnknownOrganizations(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := newOrganizationRepositoryTestDB(t)
	repo := NewRepository(db)
	ownerID := createOrganizationTestUser(t, db, "owner")
	acme := &domain.Organization{Name: "Acme", Slug: "acme", CreatedBy: ownerID}
	require.NoError(t, repo.CreateWithOwner(context.Background(), acme, &domain.OrganizationMembership{UserID: ownerID, Role: domain.OrganizationRoleOwner}))
	response.DefaultErrorMapper.Register(domain.ErrOrganizationNotFound, http.StatusNotFound, domain.CodeOrganizationNotFound)

	handler := NewOperatorHandler(repo)
	engine := gin.New()
	engine.GET("/organizations", handler.List)
	engine.GET("/organizations/:id", handler.Get)
	engine.GET("/organizations/:id/members", handler.ListMembers)
	reached := 0
	engine.GET("/organizations/:id/nested", handler.Require, func(c *gin.Context) {
		reached++
		c.Status(http.StatusNoContent)
	})

	get := func(path string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
		return recorder
	}

	missing := get("/organizations/999999/nested")
	assert.Equal(t, http.StatusNotFound, missing.Code)
	assert.Contains(t, missing.Body.String(), domain.CodeOrganizationNotFound)
	assert.Zero(t, reached)

	assert.Equal(t, http.StatusNoContent, get("/organizations/1/nested").Code)
	assert.Equal(t, 1, reached)
	assert.Equal(t, http.StatusNotFound, get("/organizations/999999").Code)
	assert.Equal(t, http.StatusBadRequest, get("/organizations?q="+strings.Repeat("a", 101)).Code)

	list := get("/organizations?q=acme")
	require.Equal(t, http.StatusOK, list.Code)
	var page struct {
		Data []OperatorOrganizationResponse `json:"data"`
		Meta struct {
			Total int64 `json:"total"`
		} `json:"meta"`
	}
	require.NoError(t, json.Unmarshal(list.Body.Bytes(), &page))
	require.Len(t, page.Data, 1)
	assert.EqualValues(t, 1, page.Meta.Total)
	assert.EqualValues(t, 1, page.Data[0].MemberCount)

	unknownMembers := get("/organizations/999999/members")
	assert.Equal(t, http.StatusNotFound, unknownMembers.Code)
	assert.Contains(t, unknownMembers.Body.String(), domain.CodeOrganizationNotFound)
	assert.Equal(t, http.StatusBadRequest, get("/organizations/0").Code)

	members := get("/organizations/1/members")
	require.Equal(t, http.StatusOK, members.Code)
	assert.Contains(t, members.Body.String(), `"email":"owner@example.com"`)
}

func TestOperatorControlsSuspendRestoreAndLimitAnOrganization(t *testing.T) {
	db := newOrganizationRepositoryTestDB(t)
	repo := NewRepository(db)
	ctx := context.Background()
	ownerID := createOrganizationTestUser(t, db, "owner")
	acme := &domain.Organization{Name: "Acme", Slug: "acme", CreatedBy: ownerID}
	require.NoError(t, repo.CreateWithOwner(ctx, acme, &domain.OrganizationMembership{UserID: ownerID, Role: domain.OrganizationRoleOwner}))

	suspend, restore := true, false
	before, after, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{suspend: &suspend, reason: "spam"})
	require.NoError(t, err)
	assert.Nil(t, before.SuspendedAt)
	require.NotNil(t, after.SuspendedAt)
	assert.Equal(t, "spam", after.SuspensionReason)
	first := *after.SuspendedAt

	_, err = repo.ResolveContext(ctx, acme.ID, ownerID)
	require.ErrorIs(t, err, domain.ErrOrganizationSuspended, "a suspended organization gives its members no context")

	_, again, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{suspend: &suspend, reason: "phishing"})
	require.NoError(t, err)
	assert.True(t, first.Equal(*again.SuspendedAt), "suspending again keeps the first suspension time")
	assert.Equal(t, "phishing", again.SuspensionReason)

	limit := 5000
	limitPointer := &limit
	_, limited, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{dailySendLimit: &limitPointer})
	require.NoError(t, err)
	require.NotNil(t, limited.DailySendLimit)
	assert.Equal(t, 5000, *limited.DailySendLimit)
	assert.NotNil(t, limited.SuspendedAt, "a limit change leaves the suspension alone")

	_, restored, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{suspend: &restore})
	require.NoError(t, err)
	assert.Nil(t, restored.SuspendedAt)
	assert.Empty(t, restored.SuspensionReason)
	_, err = repo.ResolveContext(ctx, acme.ID, ownerID)
	require.NoError(t, err)

	var cleared *int
	_, unlimited, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{dailySendLimit: &cleared})
	require.NoError(t, err)
	assert.Nil(t, unlimited.DailySendLimit)
	assert.Equal(t, domain.OutboundProviderPolicyCloudflare, unlimited.OutboundProviderPolicy)

	sesPolicy := domain.OutboundProviderPolicySES
	beforePolicy, afterSES, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{outboundProviderPolicy: &sesPolicy})
	require.NoError(t, err)
	assert.Equal(t, domain.OutboundProviderPolicyCloudflare, beforePolicy.OutboundProviderPolicy)
	assert.Equal(t, domain.OutboundProviderPolicySES, afterSES.OutboundProviderPolicy)

	failoverPolicy := domain.OutboundProviderPolicyCloudflareThenSES
	beforeFailover, afterFailover, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{outboundProviderPolicy: &failoverPolicy})
	require.NoError(t, err)
	assert.Equal(t, domain.OutboundProviderPolicySES, beforeFailover.OutboundProviderPolicy)
	assert.Equal(t, domain.OutboundProviderPolicyCloudflareThenSES, afterFailover.OutboundProviderPolicy)

	rotationPolicy := domain.OutboundProviderPolicyRoundRobin
	beforeRotation, afterRotation, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{outboundProviderPolicy: &rotationPolicy})
	require.NoError(t, err)
	assert.Equal(t, domain.OutboundProviderPolicyCloudflareThenSES, beforeRotation.OutboundProviderPolicy)
	assert.Equal(t, domain.OutboundProviderPolicyRoundRobin, afterRotation.OutboundProviderPolicy)

	_, _, err = repo.operatorUpdate(ctx, acme.ID+1000, operatorChange{suspend: &suspend, reason: "x"})
	require.ErrorIs(t, err, domain.ErrOrganizationNotFound)
}

func TestOperatorControlHandlersValidateTheirBodies(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &OperatorHandler{store: operatorStoreStub{}}
	cases := []struct {
		name, method, path, body string
		handle                   gin.HandlerFunc
		status                   int
		code                     string
	}{
		{"suspend needs a reason", http.MethodPost, "/1/suspend", `{"reason":"  "}`, h.Suspend, 422, response.ErrorCodeValidationFailed},
		{"suspend rejects control characters", http.MethodPost, "/1/suspend", `{"reason":"a\u0007b"}`, h.Suspend, 422, response.ErrorCodeValidationFailed},
		{"suspend rejects a long reason", http.MethodPost, "/1/suspend", `{"reason":"` + strings.Repeat("x", 501) + `"}`, h.Suspend, 422, response.ErrorCodeValidationFailed},
		{"suspend", http.MethodPost, "/1/suspend", `{"reason":"spam"}`, h.Suspend, 200, ""},
		{"limit is required", http.MethodPut, "/1/send-limit", `{}`, h.SetSendLimit, 422, response.ErrorCodeValidationFailed},
		{"limit rejects negatives", http.MethodPut, "/1/send-limit", `{"daily_send_limit":-1}`, h.SetSendLimit, 422, response.ErrorCodeValidationFailed},
		{"limit rejects fractions", http.MethodPut, "/1/send-limit", `{"daily_send_limit":1.5}`, h.SetSendLimit, 422, response.ErrorCodeValidationFailed},
		{"limit rejects past the maximum", http.MethodPut, "/1/send-limit", `{"daily_send_limit":1000001}`, h.SetSendLimit, 422, response.ErrorCodeValidationFailed},
		{"limit rejects a non-object", http.MethodPut, "/1/send-limit", `[]`, h.SetSendLimit, 400, response.ErrorCodeInvalidInput},
		{"limit rejects a null body", http.MethodPut, "/1/send-limit", `null`, h.SetSendLimit, 400, response.ErrorCodeInvalidInput},
		{"limit rejects zero", http.MethodPut, "/1/send-limit", `{"daily_send_limit":0}`, h.SetSendLimit, 422, response.ErrorCodeValidationFailed},
		{"limit set", http.MethodPut, "/1/send-limit", `{"daily_send_limit":5000}`, h.SetSendLimit, 200, ""},
		{"limit cleared", http.MethodPut, "/1/send-limit", `{"daily_send_limit":null}`, h.SetSendLimit, 200, ""},
		{"provider policy required", http.MethodPut, "/1/outbound-provider", `{}`, h.SetOutboundProvider, 422, response.ErrorCodeValidationFailed},
		{"provider policy rejects unknown", http.MethodPut, "/1/outbound-provider", `{"outbound_provider_policy":"smtp"}`, h.SetOutboundProvider, 422, response.ErrorCodeValidationFailed},
		{"provider policy rejects invalid json", http.MethodPut, "/1/outbound-provider", `[]`, h.SetOutboundProvider, 400, response.ErrorCodeInvalidInput},
		{"provider policy cloudflare", http.MethodPut, "/1/outbound-provider", `{"outbound_provider_policy":"cloudflare"}`, h.SetOutboundProvider, 200, ""},
		{"provider policy ses", http.MethodPut, "/1/outbound-provider", `{"outbound_provider_policy":"ses"}`, h.SetOutboundProvider, 200, ""},
		{"provider policy failover", http.MethodPut, "/1/outbound-provider", `{"outbound_provider_policy":"cloudflare_then_ses"}`, h.SetOutboundProvider, 200, ""},
		{"provider policy rotation", http.MethodPut, "/1/outbound-provider", `{"outbound_provider_policy":"round_robin"}`, h.SetOutboundProvider, 200, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			engine := gin.New()
			engine.Handle(tc.method, "/:id/"+strings.Split(tc.path, "/")[2], tc.handle)
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			request.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(recorder, request)
			require.Equal(t, tc.status, recorder.Code, recorder.Body.String())
			if tc.code != "" {
				var body struct {
					ErrorCode string `json:"error_code"`
				}
				require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
				assert.Equal(t, tc.code, body.ErrorCode)
			}
		})
	}
}

// operatorStoreStub answers every update with an empty organization.
type operatorStoreStub struct{ operatorStore }

func (operatorStoreStub) operatorUpdate(context.Context, uint, operatorChange) (*OperatorOrganizationResponse, *OperatorOrganizationResponse, error) {
	return &OperatorOrganizationResponse{}, &OperatorOrganizationResponse{}, nil
}

func TestSuspendedOrganizationBlocksMemberFeatureUpdatesAndInvitationAccept(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := newOrganizationRepositoryTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo, repo, nil, InvitationPolicy{}, nil)
	h := NewHandler(svc, NewContextResolver(svc), nil)
	h.RegisterErrorMappings(response.DefaultErrorMapper)

	ctx := context.Background()
	ownerID := createOrganizationTestUser(t, db, "route-susp-owner")
	memberID := createOrganizationTestUser(t, db, "route-susp-member")
	inviteeID := createOrganizationTestUser(t, db, "route-susp-invitee")
	outsiderID := createOrganizationTestUser(t, db, "route-susp-outsider")

	acme := &domain.Organization{Name: "Acme Suspended", Slug: "acme-suspended", CreatedBy: ownerID}
	require.NoError(t, repo.CreateWithOwner(ctx, acme, &domain.OrganizationMembership{
		UserID: ownerID, Role: domain.OrganizationRoleOwner,
	}))
	memberPO := &OrganizationMembershipPO{
		OrganizationID: acme.ID, UserID: memberID, Role: string(domain.OrganizationRoleMember),
	}
	require.NoError(t, db.Create(memberPO).Error)
	require.NoError(t, db.Model(&OrganizationMembershipPO{}).Where("id = ?", memberPO.ID).Update("can_use_mail_clients", false).Error)

	const rawToken = "oinv_suspended_route.secret_value_12345678"
	invitation := newPendingInvitation(acme.ID, ownerID, "route-susp-invitee@example.com", rawToken, time.Now().UTC())
	require.NoError(t, repo.CreateInvitation(ctx, invitation, time.Now().UTC()))

	suspend := true
	_, _, err := repo.operatorUpdate(ctx, acme.ID, operatorChange{suspend: &suspend, reason: "abuse"})
	require.NoError(t, err)

	var currentUserID uint
	engine := gin.New()
	routes := router.New(engine)
	routes.MiddlewareGroup("auth", func(c *gin.Context) {
		c.Set("userID", currentUserID)
		c.Next()
	})
	h.RegisterMiddleware(routes)
	h.RegisterRoutes(routes)

	// 1. Owner cannot mutate member feature grants on a suspended organization.
	currentUserID = ownerID
	req := httptest.NewRequest(
		http.MethodPatch,
		fmt.Sprintf("/organizations/%d/members/%d/features", acme.ID, memberPO.ID),
		strings.NewReader(`{"mail_clients":true}`),
	)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), domain.CodeOrganizationSuspended)

	var persistedMember OrganizationMembershipPO
	require.NoError(t, db.First(&persistedMember, memberPO.ID).Error)
	assert.False(t, persistedMember.CanUseMailClients, "feature grant must remain unchanged when org is suspended")

	// 2. Outsider receives 404 ORGANIZATION.NOT_FOUND without learning suspension state.
	currentUserID = outsiderID
	req = httptest.NewRequest(
		http.MethodPatch,
		fmt.Sprintf("/organizations/%d/members/%d/features", acme.ID, memberPO.ID),
		strings.NewReader(`{"mail_clients":true}`),
	)
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), domain.CodeOrganizationNotFound)

	// 3. Invitee cannot accept a pending invitation into a suspended organization.
	currentUserID = inviteeID
	req = httptest.NewRequest(
		http.MethodPost,
		"/organization-invitations/accept",
		strings.NewReader(fmt.Sprintf(`{"token":%q}`, rawToken)),
	)
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), domain.CodeOrganizationSuspended)
}
