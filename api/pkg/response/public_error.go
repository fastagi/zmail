package response

import (
	"errors"
	"net/http"
)

// PublicError marks an error as carrying an explicitly reviewed, client-safe
// detail string for 4xx HTTP responses. Raw internal errors are never
// serialized into JSON responses, and 5xx responses always omit the detail
// field even if the error implements PublicError.
type PublicError interface {
	error
	PublicDetail() string
}

type publicError struct {
	err    error
	detail string
}

func (e *publicError) Error() string {
	if e.err != nil {
		return e.err.Error()
	}
	return e.detail
}

func (e *publicError) Unwrap() error {
	return e.err
}

func (e *publicError) PublicDetail() string {
	return e.detail
}

// NewPublicError returns a standalone error carrying an explicitly reviewed,
// client-safe detail string for 4xx responses.
func NewPublicError(detail string) error {
	return &publicError{detail: detail}
}

// WithPublicDetail attaches an explicitly reviewed, client-safe detail string
// to err while preserving errors.Is and errors.As matching against err.
func WithPublicDetail(err error, detail string) error {
	if err == nil {
		return nil
	}
	return &publicError{err: err, detail: detail}
}

func publicErrorDetail(statusCode int, err error) string {
	if err == nil || statusCode >= http.StatusInternalServerError {
		return ""
	}
	var pub PublicError
	if errors.As(err, &pub) && pub != nil {
		return pub.PublicDetail()
	}
	return ""
}
