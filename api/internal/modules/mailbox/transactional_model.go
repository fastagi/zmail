package mailbox

import (
	"github.com/fastagi/zmail/api/internal/modules/mailbox/transactional"
)

type (
	TransactionalMessagePO      = transactional.TransactionalMessagePO
	TransactionalMessageEventPO = transactional.TransactionalMessageEventPO
	MailSuppressionPO           = transactional.MailSuppressionPO
)

func normalizeEmail(email string) string {
	return transactional.NormalizeEmail(email)
}
