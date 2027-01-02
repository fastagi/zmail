package mailbox

import (
	"errors"
	"fmt"

	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

func classifySendError(err error) (string, error) {
	if errors.Is(err, mailtransport.ErrNotConfigured) {
		return failureNotConfigured, ErrMailSenderNotConfigured
	}
	if mailtransport.IsTooLarge(err) {
		return mailtransport.FailureMessageTooLarge, ErrMailMessageTooLarge
	}
	var transportErr *mailtransport.Error
	if errors.As(err, &transportErr) && transportErr.Code != "" {
		return transportErr.Code, fmt.Errorf("%w: %s", ErrMailDeliveryFailed, transportErr.Code)
	}
	return failureUnknown, ErrMailDeliveryFailed
}
