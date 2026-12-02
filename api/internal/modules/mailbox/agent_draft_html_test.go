package mailbox

import (
	"strings"
	"testing"
)

func TestSanitizeAgentDraftHTML(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name      string
		in        string
		wantSub   []string
		forbidSub []string
	}{
		{
			name:    "preserves benign reply formatting",
			in:      `<p>Sure, <strong>thanks</strong>!<br>See <a href="https://example.com/docs" title="Docs">docs</a>.</p>`,
			wantSub: []string{`<p>Sure, <strong>thanks</strong>!<br/>See <a href="https://example.com/docs" rel="noopener noreferrer" title="Docs">docs</a>.</p>`},
		},
		{
			name:      "strips active tags and event handlers",
			in:        `<p onclick="alert(1)" style="color:red">Hi</p><script>alert(1)</script><style>body{display:none}</style><iframe srcdoc="<script>1</script>"></iframe><svg onload="alert(1)"></svg><img src="https://evil.example/px" onerror="alert(1)">`,
			wantSub:   []string{"<p>Hi</p>"},
			forbidSub: []string{"onclick", "style=", "<script", "<style", "<iframe", "<svg", "<img", "onerror", "onload", "alert(1)"},
		},
		{
			name:      "rejects dangerous href schemes and control obfuscation",
			in:        `<a href="javascript:alert(1)">x</a><a href="java&#x09;script:alert(1)">y</a><a href="data:text/html,<script>1</script>">z</a><a href="//evil.example">p</a><a href="mailto:hi@example.com">m</a>`,
			wantSub:   []string{`<a>x</a>`, `<a>y</a>`, `<a>z</a>`, `<a>p</a>`, `<a href="mailto:hi@example.com" rel="noopener noreferrer">m</a>`},
			forbidSub: []string{"javascript:", "data:", "//evil.example"},
		},
		{
			name:      "drops forms comments and meta refresh",
			in:        `<!-- hidden --><meta http-equiv="refresh" content="0;url=https://evil.example"><form action="https://evil.example"><input name="pw"><button>Go</button></form><p>Visible</p>`,
			wantSub:   []string{"<p>Visible</p>"},
			forbidSub: []string{"hidden", "<meta", "refresh", "<form", "<input", "<button"},
		},
		{
			name:      "unwraps unknown benign tags while preserving text",
			in:        `<font size="5">Hello <b>world</b></font>`,
			wantSub:   []string{"Hello <b>world</b>"},
			forbidSub: []string{"<font"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := sanitizeAgentDraftHTML(tc.in)
			for _, w := range tc.wantSub {
				if !strings.Contains(got, w) {
					t.Fatalf("expected %q in sanitized HTML, got: %s", w, got)
				}
			}
			for _, f := range tc.forbidSub {
				if strings.Contains(strings.ToLower(got), strings.ToLower(f)) {
					t.Fatalf("forbidden %q survived sanitization: %s", f, got)
				}
			}
		})
	}
}
