package mailbox

import (
	"bytes"
	"net/url"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

const maxAgentDraftHTMLDepth = 128

// agentDraftDroppedTags are active, embedded, form, or document-head elements removed along with
// their entire subtrees when sanitizing agent-authored reply draft HTML.
var agentDraftDroppedTags = map[string]bool{
	"script":   true,
	"style":    true,
	"iframe":   true,
	"frame":    true,
	"frameset": true,
	"object":   true,
	"embed":    true,
	"applet":   true,
	"svg":      true,
	"math":     true,
	"template": true,
	"noscript": true,
	"form":     true,
	"input":    true,
	"button":   true,
	"select":   true,
	"textarea": true,
	"meta":     true,
	"link":     true,
	"base":     true,
	"head":     true,
	"title":    true,
	"audio":    true,
	"video":    true,
	"source":   true,
	"canvas":   true,
	"img":      true,
}

// agentDraftAllowedTags is the strict allowlist of benign reply formatting elements kept in agent
// draft HTML. Any non-dropped tag outside this set is unwrapped (its sanitized children remain).
var agentDraftAllowedTags = map[string]bool{
	"p":          true,
	"br":         true,
	"div":        true,
	"span":       true,
	"b":          true,
	"strong":     true,
	"i":          true,
	"em":         true,
	"u":          true,
	"s":          true,
	"strike":     true,
	"del":        true,
	"ins":        true,
	"sub":        true,
	"sup":        true,
	"blockquote": true,
	"pre":        true,
	"code":       true,
	"ul":         true,
	"ol":         true,
	"li":         true,
	"h1":         true,
	"h2":         true,
	"h3":         true,
	"h4":         true,
	"h5":         true,
	"h6":         true,
	"hr":         true,
	"a":          true,
	"table":      true,
	"thead":      true,
	"tbody":      true,
	"tfoot":      true,
	"tr":         true,
	"th":         true,
	"td":         true,
}

// sanitizeAgentDraftHTML parses an HTML fragment and retains only allowlisted formatting tags and
// safe attributes, stripping scripts, event handlers, styles, remote media, and unsafe links.
func sanitizeAgentDraftHTML(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	bodyCtx := &html.Node{
		Type:     html.ElementNode,
		DataAtom: atom.Body,
		Data:     "body",
	}
	nodes, err := html.ParseFragment(strings.NewReader(raw), bodyCtx)
	if err != nil {
		return ""
	}
	root := &html.Node{Type: html.DocumentNode}
	for _, n := range nodes {
		appendSanitizedDraftNode(root, n, 0)
	}
	var out bytes.Buffer
	for c := root.FirstChild; c != nil; c = c.NextSibling {
		if renderErr := html.Render(&out, c); renderErr != nil {
			return ""
		}
	}
	return out.String()
}

func appendSanitizedDraftNode(parent, src *html.Node, depth int) {
	if src == nil || depth > maxAgentDraftHTMLDepth {
		return
	}
	switch src.Type {
	case html.TextNode:
		parent.AppendChild(&html.Node{
			Type: html.TextNode,
			Data: src.Data,
		})
	case html.ElementNode:
		tag := strings.ToLower(src.Data)
		if agentDraftDroppedTags[tag] {
			return
		}
		if !agentDraftAllowedTags[tag] {
			for c := src.FirstChild; c != nil; c = c.NextSibling {
				appendSanitizedDraftNode(parent, c, depth+1)
			}
			return
		}
		clean := &html.Node{
			Type:     html.ElementNode,
			DataAtom: atom.Lookup([]byte(tag)),
			Data:     tag,
			Attr:     sanitizeAgentDraftAttrs(tag, src.Attr),
		}
		for c := src.FirstChild; c != nil; c = c.NextSibling {
			appendSanitizedDraftNode(clean, c, depth+1)
		}
		parent.AppendChild(clean)
	default:
		// Comments, doctypes, and raw or error nodes never reach a sanitized draft.
	}
}

func sanitizeAgentDraftAttrs(tag string, attrs []html.Attribute) []html.Attribute {
	var clean []html.Attribute
	switch tag {
	case "a":
		var safeHref string
		var title string
		for _, attr := range attrs {
			if attr.Namespace != "" {
				continue
			}
			switch strings.ToLower(attr.Key) {
			case "href":
				if safeHref == "" {
					if validated, ok := sanitizeAgentDraftHref(attr.Val); ok {
						safeHref = validated
					}
				}
			case "title":
				if title == "" {
					title = strings.TrimSpace(attr.Val)
				}
			}
		}
		if safeHref != "" {
			clean = append(clean,
				html.Attribute{Key: "href", Val: safeHref},
				html.Attribute{Key: "rel", Val: "noopener noreferrer"},
			)
		}
		if title != "" {
			clean = append(clean, html.Attribute{Key: "title", Val: title})
		}
	case "td", "th":
		for _, attr := range attrs {
			if attr.Namespace != "" {
				continue
			}
			key := strings.ToLower(attr.Key)
			if key == "colspan" || key == "rowspan" {
				if n, err := strconv.Atoi(strings.TrimSpace(attr.Val)); err == nil && n >= 1 && n <= 20 {
					clean = append(clean, html.Attribute{Key: key, Val: strconv.Itoa(n)})
				}
			}
		}
	}
	return clean
}

func sanitizeAgentDraftHref(raw string) (string, bool) {
	// Reject embedded control characters or leading/trailing obfuscation whitespace before parsing.
	stripped := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(raw))
	if stripped == "" || strings.HasPrefix(stripped, "//") {
		return "", false
	}
	parsed, err := url.Parse(stripped)
	if err != nil {
		return "", false
	}
	switch strings.ToLower(parsed.Scheme) {
	case "http", "https":
		if parsed.Host == "" {
			return "", false
		}
		return parsed.String(), true
	case "mailto":
		if parsed.Opaque == "" {
			return "", false
		}
		return parsed.String(), true
	default:
		return "", false
	}
}
