package backup

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/smithy-go"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/pkg/tracedhttp"
)

type s3ClientAPI interface {
	PutObject(context.Context, *s3.PutObjectInput, ...func(*s3.Options)) (*s3.PutObjectOutput, error)
	GetObject(context.Context, *s3.GetObjectInput, ...func(*s3.Options)) (*s3.GetObjectOutput, error)
	ListObjectsV2(context.Context, *s3.ListObjectsV2Input, ...func(*s3.Options)) (*s3.ListObjectsV2Output, error)
	DeleteObject(context.Context, *s3.DeleteObjectInput, ...func(*s3.Options)) (*s3.DeleteObjectOutput, error)
}

// S3Store stores and retrieves encrypted offsite backup artifacts in an S3-compatible bucket.
type S3Store struct {
	client          s3ClientAPI
	bucket          string
	accessKeyID     string
	secretAccessKey string
}

var _ backupcap.Store = (*S3Store)(nil)

// NewS3Store constructs an AWS SDK v2 S3 client configured strictly from cfg without reading
// ambient AWS profiles or environment variables.
func NewS3Store(cfg config.BackupConfig) (*S3Store, error) {
	endpointRaw := strings.TrimSpace(cfg.Endpoint)
	region := strings.TrimSpace(cfg.Region)
	bucket := strings.TrimSpace(cfg.Bucket)
	accessKeyID := strings.TrimSpace(cfg.AccessKeyID)
	secretAccessKey := strings.TrimSpace(cfg.SecretAccessKey)

	if endpointRaw == "" || region == "" || bucket == "" || accessKeyID == "" || secretAccessKey == "" {
		return nil, errors.New("backup: endpoint, region, bucket, and S3 credentials are required")
	}

	parsed, err := url.Parse(endpointRaw)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, errors.New("backup: endpoint must be a valid http or https URL")
	}

	timeout := cfg.RequestTimeout
	if timeout <= 0 {
		timeout = config.DefaultBackupRequestTimeout
	}

	awsCfg := aws.Config{
		Region: region,
		Credentials: aws.NewCredentialsCache(
			credentials.NewStaticCredentialsProvider(accessKeyID, secretAccessKey, ""),
		),
		HTTPClient: &http.Client{
			Timeout:   timeout,
			Transport: tracedhttp.NewTransport(nil, "backup-s3"),
		},
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
		RetryMaxAttempts:           3,
		RetryMode:                  aws.RetryModeStandard,
	}

	client := s3.NewFromConfig(awsCfg, func(o *s3.Options) {
		o.BaseEndpoint = aws.String(strings.TrimRight(endpointRaw, "/"))
		o.UsePathStyle = true
	})

	return &S3Store{
		client:          client,
		bucket:          bucket,
		accessKeyID:     accessKeyID,
		secretAccessKey: secretAccessKey,
	}, nil
}

// PutObject uploads an object using an unsigned payload header compatible with R2, MinIO, and S3.
func (s *S3Store) PutObject(
	ctx context.Context,
	key string,
	body io.Reader,
	size int64,
	contentType string,
) error {
	if err := s.validateOp(ctx, key); err != nil {
		return err
	}
	if body == nil || size < 0 {
		return errors.New("backup: object body and non-negative size are required")
	}

	input := &s3.PutObjectInput{
		Bucket:        aws.String(s.bucket),
		Key:           aws.String(key),
		Body:          body,
		ContentLength: aws.Int64(size),
	}
	if ct := strings.TrimSpace(contentType); ct != "" {
		input.ContentType = aws.String(ct)
	}

	_, err := s.client.PutObject(
		ctx,
		input,
		s3.WithAPIOptions(v4.SwapComputePayloadSHA256ForUnsignedPayloadMiddleware),
	)
	return s.wrapError("put object", key, err)
}

// GetObject downloads an object stream from the configured bucket.
func (s *S3Store) GetObject(ctx context.Context, key string) (io.ReadCloser, error) {
	if err := s.validateOp(ctx, key); err != nil {
		return nil, err
	}

	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return nil, s.wrapError("get object", key, err)
	}
	if out == nil || out.Body == nil {
		return nil, errors.New("backup: object store returned empty response body")
	}
	return out.Body, nil
}

// ListObjects returns all objects matching prefix across paginated ListObjectsV2 responses.
func (s *S3Store) ListObjects(ctx context.Context, prefix string) ([]backupcap.ObjectInfo, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if s == nil || s.client == nil || s.bucket == "" {
		return nil, errors.New("backup: object store is not initialized")
	}

	results := make([]backupcap.ObjectInfo, 0)
	var token *string
	seenTokens := make(map[string]struct{})

	for {
		out, err := s.client.ListObjectsV2(ctx, &s3.ListObjectsV2Input{
			Bucket:            aws.String(s.bucket),
			Prefix:            aws.String(prefix),
			ContinuationToken: token,
		})
		if err != nil {
			return nil, s.wrapError("list objects", prefix, err)
		}
		if out == nil {
			break
		}

		for _, item := range out.Contents {
			var lastMod time.Time
			if item.LastModified != nil {
				lastMod = item.LastModified.UTC()
			}
			results = append(results, backupcap.ObjectInfo{
				Key:          aws.ToString(item.Key),
				Size:         aws.ToInt64(item.Size),
				LastModified: lastMod,
			})
		}

		if !aws.ToBool(out.IsTruncated) {
			break
		}
		next := aws.ToString(out.NextContinuationToken)
		if next == "" {
			break
		}
		if _, dup := seenTokens[next]; dup {
			return nil, errors.New("backup: object store pagination returned repeated continuation token")
		}
		seenTokens[next] = struct{}{}
		token = aws.String(next)
	}

	return results, nil
}

// DeleteObject removes an object from the configured bucket.
func (s *S3Store) DeleteObject(ctx context.Context, key string) error {
	if err := s.validateOp(ctx, key); err != nil {
		return err
	}

	_, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	})
	if err != nil && isNotFoundS3Error(err) {
		return nil
	}
	return s.wrapError("delete object", key, err)
}

func (s *S3Store) validateOp(ctx context.Context, key string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if s == nil || s.client == nil || s.bucket == "" {
		return errors.New("backup: object store is not initialized")
	}
	if strings.TrimSpace(key) == "" {
		return errors.New("backup: object key is required")
	}
	return nil
}

func (s *S3Store) wrapError(op string, key string, err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("backup: s3 %s %q failed (%s): %w", op, key, s.redactSecrets(err.Error()), context.DeadlineExceeded)
	}
	if errors.Is(err, context.Canceled) {
		return fmt.Errorf("backup: s3 %s %q failed (%s): %w", op, key, s.redactSecrets(err.Error()), context.Canceled)
	}
	if isNotFoundS3Error(err) {
		return fmt.Errorf("%w: s3 %s %q", backupcap.ErrBackupNotFound, op, key)
	}
	return fmt.Errorf("backup: s3 %s %q failed: %s", op, key, s.redactSecrets(err.Error()))
}

func (s *S3Store) redactSecrets(msg string) string {
	if s == nil {
		return msg
	}
	if s.accessKeyID != "" {
		msg = strings.ReplaceAll(msg, s.accessKeyID, "[REDACTED]")
	}
	if s.secretAccessKey != "" {
		msg = strings.ReplaceAll(msg, s.secretAccessKey, "[REDACTED]")
	}
	return msg
}

func isNotFoundS3Error(err error) bool {
	var apiErr smithy.APIError
	if !errors.As(err, &apiErr) {
		return false
	}
	switch apiErr.ErrorCode() {
	case "NoSuchKey", "NotFound", "404":
		return true
	default:
		return false
	}
}
