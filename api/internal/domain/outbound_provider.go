package domain

// OutboundProviderPolicy selects which outbound mail provider(s) deliver an organization's mail.
type OutboundProviderPolicy string

const (
	// OutboundProviderPolicyCloudflare delivers through Cloudflare Email Sending (default).
	OutboundProviderPolicyCloudflare OutboundProviderPolicy = "cloudflare"
	// OutboundProviderPolicySES delivers through Amazon SES.
	OutboundProviderPolicySES OutboundProviderPolicy = "ses"
	// OutboundProviderPolicyCloudflareThenSES attempts Cloudflare first and fails over to Amazon SES
	// only on quota/rate-limit (429) or 5xx responses, never on 4xx content rejections.
	OutboundProviderPolicyCloudflareThenSES OutboundProviderPolicy = "cloudflare_then_ses"
	// OutboundProviderPolicyRoundRobin alternates first attempts between Cloudflare and SES.
	OutboundProviderPolicyRoundRobin OutboundProviderPolicy = "round_robin"
)

// Valid reports whether the policy is one of the accepted values.
func (p OutboundProviderPolicy) Valid() bool {
	switch p {
	case OutboundProviderPolicyCloudflare, OutboundProviderPolicySES,
		OutboundProviderPolicyCloudflareThenSES, OutboundProviderPolicyRoundRobin:
		return true
	default:
		return false
	}
}

// Normalized returns the policy, defaulting an empty value to OutboundProviderPolicyCloudflare.
func (p OutboundProviderPolicy) Normalized() OutboundProviderPolicy {
	if p == "" {
		return OutboundProviderPolicyCloudflare
	}
	return p
}
