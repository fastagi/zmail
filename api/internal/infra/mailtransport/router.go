package mailtransport

import (
	"context"
	"strings"
)

// Outbound provider routing policies matching domain.OutboundProviderPolicy.
const (
	PolicyCloudflare        = "cloudflare"
	PolicySES               = "ses"
	PolicyCloudflareThenSES = "cloudflare_then_ses"
)

// RouteSend dispatches one outbound message according to an organization's provider policy.
//
// Policy rules:
//   - "" or "cloudflare": send through primary only (preserves existing behavior for organizations
//     that do not opt in).
//   - "ses": send through ses only; returns ErrNotConfigured when ses is nil.
//   - "cloudflare_then_ses": attempt primary first; fail over to ses ONLY when primary answered
//     with a quota/rate-limit (429) or 5xx response (ShouldFailover(err) == true) and ses is
//     configured. Never fails over on 4xx content rejections or unknown-outcome network failures.
func RouteSend(ctx context.Context, policy string, primary, ses Transport, mail Message) (Result, error) {
	switch strings.ToLower(strings.TrimSpace(policy)) {
	case "", PolicyCloudflare:
		if primary == nil {
			return Result{}, ErrNotConfigured
		}
		return primary.Send(ctx, mail)
	case PolicySES:
		if ses == nil {
			return Result{}, ErrNotConfigured
		}
		return ses.Send(ctx, mail)
	case PolicyCloudflareThenSES:
		if primary == nil {
			return Result{}, ErrNotConfigured
		}
		result, err := primary.Send(ctx, mail)
		if err == nil {
			return result, nil
		}
		if !ShouldFailover(err) || ses == nil {
			return result, err
		}
		return ses.Send(ctx, mail)
	default:
		if primary == nil {
			return Result{}, ErrNotConfigured
		}
		return primary.Send(ctx, mail)
	}
}
