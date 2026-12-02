package backup

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
)

type fakeS3Object struct {
	data         []byte
	contentType  string
	lastModified time.Time
	etag         string
}

type fakeS3Server struct {
	server  *httptest.Server
	bucket  string
	mu      sync.RWMutex
	objects map[string]fakeS3Object
	maxKeys int
	failPut bool
}

type listBucketResultXML struct {
	XMLName               xml.Name              `xml:"ListBucketResult"`
	Xmlns                 string                `xml:"xmlns,attr"`
	Name                  string                `xml:"Name"`
	Prefix                string                `xml:"Prefix"`
	KeyCount              int                   `xml:"KeyCount"`
	MaxKeys               int                   `xml:"MaxKeys"`
	IsTruncated           bool                  `xml:"IsTruncated"`
	NextContinuationToken string                `xml:"NextContinuationToken,omitempty"`
	Contents              []listBucketObjectXML `xml:"Contents"`
}

type listBucketObjectXML struct {
	Key          string `xml:"Key"`
	LastModified string `xml:"LastModified"`
	ETag         string `xml:"ETag"`
	Size         int64  `xml:"Size"`
}

func newFakeS3Server(t *testing.T, bucket string) *fakeS3Server {
	t.Helper()
	f := &fakeS3Server{
		bucket:  bucket,
		objects: make(map[string]fakeS3Object),
		maxKeys: 1000,
	}
	f.server = httptest.NewServer(http.HandlerFunc(f.handle))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeS3Server) URL() string {
	return f.server.URL
}

func (f *fakeS3Server) SetMaxKeys(n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.maxKeys = n
}

func (f *fakeS3Server) SetFailPut(fail bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failPut = fail
}

func (f *fakeS3Server) RawObject(key string) ([]byte, bool) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	obj, ok := f.objects[key]
	if !ok {
		return nil, false
	}
	cp := make([]byte, len(obj.data))
	copy(cp, obj.data)
	return cp, true
}

func (f *fakeS3Server) OverwriteObject(key string, data []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	obj := f.objects[key]
	cp := make([]byte, len(data))
	copy(cp, data)
	sum := md5.Sum(cp)
	obj.data = cp
	obj.etag = `"` + hex.EncodeToString(sum[:]) + `"`
	obj.lastModified = time.Now().UTC()
	f.objects[key] = obj
}

func (f *fakeS3Server) Keys() []string {
	f.mu.RLock()
	defer f.mu.RUnlock()
	keys := make([]string, 0, len(f.objects))
	for k := range f.objects {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func (f *fakeS3Server) handle(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.TrimPrefix(r.URL.Path, "/")
	parts := strings.SplitN(trimmed, "/", 2)
	bucket := parts[0]
	key := ""
	if len(parts) == 2 {
		key = parts[1]
	}

	if bucket != f.bucket {
		writeS3Error(w, http.StatusNotFound, "NoSuchBucket", "The specified bucket does not exist.")
		return
	}

	if key == "" && r.Method == http.MethodGet && r.URL.Query().Get("list-type") == "2" {
		f.handleListV2(w, r)
		return
	}

	if key == "" {
		writeS3Error(w, http.StatusBadRequest, "InvalidRequest", "Object key is required.")
		return
	}

	switch r.Method {
	case http.MethodPut:
		f.handlePut(w, r, key)
	case http.MethodGet:
		f.handleGet(w, key, true)
	case http.MethodHead:
		f.handleGet(w, key, false)
	case http.MethodDelete:
		f.handleDelete(w, key)
	default:
		writeS3Error(w, http.StatusMethodNotAllowed, "MethodNotAllowed", "Unsupported method.")
	}
}

func (f *fakeS3Server) handlePut(w http.ResponseWriter, r *http.Request, key string) {
	f.mu.RLock()
	shouldFail := f.failPut
	f.mu.RUnlock()
	if shouldFail {
		writeS3Error(w, http.StatusInternalServerError, "InternalError", "injected put failure")
		return
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		writeS3Error(w, http.StatusBadRequest, "IncompleteBody", "Failed to read request body.")
		return
	}
	sum := md5.Sum(body)
	etag := `"` + hex.EncodeToString(sum[:]) + `"`

	f.mu.Lock()
	f.objects[key] = fakeS3Object{
		data:         body,
		contentType:  r.Header.Get("Content-Type"),
		lastModified: time.Now().UTC(),
		etag:         etag,
	}
	f.mu.Unlock()

	w.Header().Set("ETag", etag)
	w.WriteHeader(http.StatusOK)
}

func (f *fakeS3Server) handleGet(w http.ResponseWriter, key string, includeBody bool) {
	f.mu.RLock()
	obj, ok := f.objects[key]
	f.mu.RUnlock()
	if !ok {
		writeS3Error(w, http.StatusNotFound, "NoSuchKey", "The specified key does not exist.")
		return
	}

	if obj.contentType != "" {
		w.Header().Set("Content-Type", obj.contentType)
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(obj.data)))
	w.Header().Set("ETag", obj.etag)
	w.Header().Set("Last-Modified", obj.lastModified.UTC().Format(http.TimeFormat))
	w.WriteHeader(http.StatusOK)
	if includeBody {
		_, _ = w.Write(obj.data)
	}
}

func (f *fakeS3Server) handleDelete(w http.ResponseWriter, key string) {
	f.mu.Lock()
	delete(f.objects, key)
	f.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

func (f *fakeS3Server) handleListV2(w http.ResponseWriter, r *http.Request) {
	prefix := r.URL.Query().Get("prefix")
	token := r.URL.Query().Get("continuation-token")

	f.mu.RLock()
	limit := f.maxKeys
	if limit <= 0 {
		limit = 1000
	}
	if rawMax := r.URL.Query().Get("max-keys"); rawMax != "" {
		if parsed, err := strconv.Atoi(rawMax); err == nil && parsed > 0 && parsed < limit {
			limit = parsed
		}
	}

	matching := make([]string, 0, len(f.objects))
	for k := range f.objects {
		if strings.HasPrefix(k, prefix) {
			matching = append(matching, k)
		}
	}
	sort.Strings(matching)

	startIdx := 0
	if token != "" {
		if idx, err := strconv.Atoi(token); err == nil && idx >= 0 {
			startIdx = idx
		}
	}
	if startIdx > len(matching) {
		startIdx = len(matching)
	}

	endIdx := startIdx + limit
	isTruncated := false
	nextToken := ""
	if endIdx < len(matching) {
		isTruncated = true
		nextToken = strconv.Itoa(endIdx)
	} else {
		endIdx = len(matching)
	}

	contents := make([]listBucketObjectXML, 0, endIdx-startIdx)
	for _, k := range matching[startIdx:endIdx] {
		obj := f.objects[k]
		contents = append(contents, listBucketObjectXML{
			Key:          k,
			LastModified: obj.lastModified.UTC().Format("2006-01-02T15:04:05.000Z"),
			ETag:         obj.etag,
			Size:         int64(len(obj.data)),
		})
	}
	f.mu.RUnlock()

	result := listBucketResultXML{
		Xmlns:                 "http://s3.amazonaws.com/doc/2006-03-01/",
		Name:                  f.bucket,
		Prefix:                prefix,
		KeyCount:              len(contents),
		MaxKeys:               limit,
		IsTruncated:           isTruncated,
		NextContinuationToken: nextToken,
		Contents:              contents,
	}

	payload, err := xml.Marshal(result)
	if err != nil {
		writeS3Error(w, http.StatusInternalServerError, "InternalError", "marshal xml failed")
		return
	}

	w.Header().Set("Content-Type", "application/xml")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(xml.Header))
	_, _ = w.Write(payload)
}

func writeS3Error(w http.ResponseWriter, status int, code string, message string) {
	w.Header().Set("Content-Type", "application/xml")
	w.WriteHeader(status)
	_, _ = fmt.Fprintf(w, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>%s</Code><Message>%s</Message></Error>`, code, message)
}

func TestS3StoreRoundTrip(t *testing.T) {
	srv := newFakeS3Server(t, "zmail-test-bucket")
	srv.SetMaxKeys(2) // Force multi-page ListObjectsV2 pagination.

	store, err := NewS3Store(config.BackupConfig{
		Enabled:         true,
		Endpoint:        srv.URL(),
		Region:          "auto",
		Bucket:          "zmail-test-bucket",
		AccessKeyID:     "test-access-key-secret-id",
		SecretAccessKey: "super-secret-access-key-value",
		RequestTimeout:  10 * time.Second,
	})
	require.NoError(t, err)

	ctx := context.Background()
	for i := 1; i <= 5; i++ {
		key := fmt.Sprintf("zmail-backups/backups/id-%02d/metadata.json", i)
		body := []byte(fmt.Sprintf(`{"backup_id":"id-%02d"}`, i))
		require.NoError(t, store.PutObject(ctx, key, bytes.NewReader(body), int64(len(body)), "application/json"))
	}
	// Put an unrelated object outside the listed prefix.
	unrelated := []byte("outside-prefix")
	require.NoError(t, store.PutObject(ctx, "other/file.txt", bytes.NewReader(unrelated), int64(len(unrelated)), "text/plain"))

	listed, err := store.ListObjects(ctx, "zmail-backups/backups/")
	require.NoError(t, err)
	require.Len(t, listed, 5)
	for i, obj := range listed {
		assert.Equal(t, fmt.Sprintf("zmail-backups/backups/id-%02d/metadata.json", i+1), obj.Key)
		assert.Greater(t, obj.Size, int64(0))
		assert.False(t, obj.LastModified.IsZero())
	}

	rc, err := store.GetObject(ctx, "zmail-backups/backups/id-03/metadata.json")
	require.NoError(t, err)
	gotBytes, err := io.ReadAll(rc)
	require.NoError(t, err)
	require.NoError(t, rc.Close())
	assert.Equal(t, `{"backup_id":"id-03"}`, string(gotBytes))

	_, err = store.GetObject(ctx, "zmail-backups/backups/missing/metadata.json")
	require.Error(t, err)
	assert.ErrorIs(t, err, backupcap.ErrBackupNotFound)

	require.NoError(t, store.DeleteObject(ctx, "zmail-backups/backups/id-03/metadata.json"))
	listedAfterDelete, err := store.ListObjects(ctx, "zmail-backups/backups/")
	require.NoError(t, err)
	assert.Len(t, listedAfterDelete, 4)

	// Verify server errors do not leak credentials.
	srv.SetFailPut(true)
	putErr := store.PutObject(ctx, "zmail-backups/fail.bin", bytes.NewReader([]byte("x")), 1, "application/octet-stream")
	require.Error(t, putErr)
	assert.NotContains(t, putErr.Error(), "test-access-key-secret-id")
	assert.NotContains(t, putErr.Error(), "super-secret-access-key-value")
}

func TestS3StoreWrapErrorRedactsSecretsOnContextDeadline(t *testing.T) {
	store := &S3Store{
		accessKeyID:     "AKIA-LEAK-TEST-12345",
		secretAccessKey: "SECRET-LEAK-TEST-67890",
	}

	deadlineErr := fmt.Errorf("request failed with access=%s secret=%s: %w", store.accessKeyID, store.secretAccessKey, context.DeadlineExceeded)
	wrappedDeadline := store.wrapError("put object", "k1", deadlineErr)
	require.Error(t, wrappedDeadline)
	assert.ErrorIs(t, wrappedDeadline, context.DeadlineExceeded)
	assert.NotContains(t, wrappedDeadline.Error(), store.accessKeyID)
	assert.NotContains(t, wrappedDeadline.Error(), store.secretAccessKey)

	canceledErr := fmt.Errorf("canceled with access=%s secret=%s: %w", store.accessKeyID, store.secretAccessKey, context.Canceled)
	wrappedCanceled := store.wrapError("get object", "k2", canceledErr)
	require.Error(t, wrappedCanceled)
	assert.ErrorIs(t, wrappedCanceled, context.Canceled)
	assert.NotContains(t, wrappedCanceled.Error(), store.accessKeyID)
	assert.NotContains(t, wrappedCanceled.Error(), store.secretAccessKey)
}

func TestPGToolEnvAndRedaction(t *testing.T) {
	secret := "ultra-secret-pg-password-98765"
	tool := NewPGTool(config.DatabaseConfig{
		Host:     "127.0.0.1",
		Port:     5432,
		Name:     "zmail",
		Username: "postgres",
		Password: secret,
		SSLMode:  "require",
	}, nil)

	env := tool.pgEnv()
	var foundPassword, foundSSL string
	for _, entry := range env {
		if v, ok := strings.CutPrefix(entry, "PGPASSWORD="); ok {
			foundPassword = v
		}
		if v, ok := strings.CutPrefix(entry, "PGSSLMODE="); ok {
			foundSSL = v
		}
	}
	assert.Equal(t, secret, foundPassword)
	assert.Equal(t, "require", foundSSL)

	redacted := tool.sanitizeOutput("pg_dump: error connecting with password=" + secret)
	assert.NotContains(t, redacted, secret)
	assert.Contains(t, redacted, "[REDACTED]")

	buf := newLimitedBuffer(10)
	_, err := buf.Write([]byte("0123456789abcdef"))
	require.NoError(t, err)
	assert.Equal(t, "0123456789 [truncated]", buf.String())
}

func TestRepositoryHandlesNilDB(t *testing.T) {
	repo := NewRepository(nil)
	ctx := context.Background()

	assert.ErrorIs(t, repo.RecordRun(ctx, backupcap.RunRecord{BackupID: "b1"}), ErrDatabaseUnavailable)
	_, err := repo.LatestRun(ctx)
	assert.ErrorIs(t, err, ErrDatabaseUnavailable)
	_, err = repo.LatestSuccessfulRun(ctx)
	assert.ErrorIs(t, err, ErrDatabaseUnavailable)
	_, err = repo.ListRecentRuns(ctx, 10)
	assert.ErrorIs(t, err, ErrDatabaseUnavailable)
}
