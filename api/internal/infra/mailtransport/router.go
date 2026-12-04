package mailtransport

import (
	"context"
	"errors"
	"net/http"
	"strings"
)

// Outbound provider routing policies matching domain.OutboundProviderPolicy.
const (
	PolicyCloudflare        = "cloudflare"
	PolicySES               = "ses"
	PolicyCloudflareThenSES = "cloudflare_then_ses"
	PolicyRoundRobin        = "round_robin"
)

// RouteSend dispatches one outbound message according to an organization's provider policy.
//
// Policy rules:
//   - "" or "cloudflare": send through primary only (preserves existing behavior for organizations
//     that do not opt in).
//   - "ses": send through ses only; returns ErrNotConfigured when ses is nil.
//   - "cloudflare_then_ses": try primary first and then the alternate on quota or 5xx responses.
//   - "round_robin": the caller supplies both transports in rotation order. A known credential
//     rejection or unavailable local configuration can also advance to the alternate.
func RouteSend(ctx context.Context, policy string, primary, alternate Transport, mail Message) (Result, error) {
	policy = strings.ToLower(strings.TrimSpace(policy))
	switch policy {
	case "", PolicyCloudflare:
		if primary == nil {
			return Result{}, ErrNotConfigured
		}
		return primary.Send(ctx, mail)
	case PolicySES:
		if alternate == nil {
			return Result{}, ErrNotConfigured
		}
		return alternate.Send(ctx, mail)
	case PolicyCloudflareThenSES, PolicyRoundRobin:
		if primary == nil {
			return Result{}, ErrNotConfigured
		}
		result, err := primary.Send(ctx, mail)
		if err == nil || alternate == nil || !mayTryAlternate(policy, err) || ctx.Err() != nil {
			return result, err
		}
		return alternate.Send(ctx, mail)
	default:
		if primary == nil {
			return Result{}, ErrNotConfigured
		}
		return primary.Send(ctx, mail)
	}
}

func mayTryAlternate(policy string, err error) bool {
	if ShouldFailover(err) {
		return true
	}
	if policy != PolicyRoundRobin {
		return false
	}
	var rejection *Error
	return errors.Is(err, ErrNotConfigured) ||
		(errors.As(err, &rejection) && rejection != nil && rejection.Responded && rejection.StatusCode == http.StatusUnauthorized)
}
