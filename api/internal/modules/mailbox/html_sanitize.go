package mailbox

import (
	"net/url"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

var dropMailSubtreeTags = map[string]struct{}{
	"applet": {}, "area": {}, "audio": {}, "base": {}, "button": {}, "canvas": {},
	"datalist": {}, "dialog": {}, "embed": {}, "form": {}, "frame": {}, "frameset": {},
	"head": {}, "iframe": {}, "input": {}, "keygen": {}, "link": {}, "map": {},
	"marquee": {}, "math": {}, "meta": {}, "noembed": {}, "noframes": {}, "noscript": {},
	"object": {}, "optgroup": {}, "option": {}, "output": {}, "param": {}, "plaintext": {},
	"portal": {}, "script": {}, "select": {}, "source": {}, "svg": {}, "template": {},
	"textarea": {}, "title": {}, "track": {}, "video": {}, "xmp": {},
}

var allowedMailHTMLTags = map[string]struct{}{
	"a": {}, "abbr": {}, "address": {}, "article": {}, "aside": {}, "b": {}, "big": {},
	"blockquote": {}, "br": {}, "caption": {}, "center": {}, "cite": {}, "code": {},
	"col": {}, "colgroup": {}, "dd": {}, "del": {}, "div": {}, "dl": {}, "dt": {},
	"em": {}, "figcaption": {}, "figure": {}, "font": {}, "footer": {}, "h1": {}, "h2": {},
	"h3": {}, "h4": {}, "h5": {}, "h6": {}, "header": {}, "hr": {}, "i": {}, "img": {},
	"ins": {}, "li": {}, "main": {}, "mark": {}, "nav": {}, "ol": {}, "p": {}, "pre": {},
	"q": {}, "s": {}, "section": {}, "small": {}, "span": {}, "strike": {}, "strong": {},
	"sub": {}, "sup": {}, "table": {}, "tbody": {}, "td": {}, "tfoot": {}, "th": {},
	"thead": {}, "time": {}, "tr": {}, "u": {}, "ul": {}, "wbr": {},
}

var voidMailHTMLTags = map[string]struct{}{
	"br": {}, "col": {}, "hr": {}, "img": {}, "wbr": {},
}

var globalMailHTMLAttrs = map[string]struct{}{
	"align": {}, "bgcolor": {}, "class": {}, "color": {}, "dir": {}, "height": {},
	"id": {}, "lang": {}, "role": {}, "title": {}, "valign": {}, "width": {},
}

var tagMailHTMLAttrs = map[string]map[string]struct{}{
	"a":          {"name": {}, "rel": {}, "target": {}},
	"col":        {"span": {}},
	"colgroup":   {"span": {}},
	"font":       {"face": {}, "size": {}},
	"img":        {"alt": {}, "border": {}, "hspace": {}, "vspace": {}},
	"li":         {"value": {}},
	"ol":         {"reversed": {}, "start": {}, "type": {}},
	"table":      {"border": {}, "cellpadding": {}, "cellspacing": {}, "summary": {}},
	"td":         {"colspan": {}, "headers": {}, "nowrap": {}, "rowspan": {}, "scope": {}},
	"th":         {"colspan": {}, "headers": {}, "nowrap": {}, "rowspan": {}, "scope": {}},
	"time":       {"datetime": {}},
	"tr":         {"nowrap": {}},
}

var allowedMailDataImgPrefixes = []string{
	"data:image/png;base64,",
	"data:image/jpeg;base64,",
	"data:image/jpg;base64,",
	"data:image/gif;base64,",
	"data:image/webp;base64,",
}

// sanitizeMailHTML scrubs untrusted email HTML using an HTML5 parser and a strict allowlist.
// It removes navigation/meta directives (<meta http-equiv="refresh">, <base>, <link>),
// executable or foreign-namespace trees (<script>, <iframe>, <svg>, <math>, <form>, <object>,
// <embed>, <noscript>, <template>), HTML comments, event handlers, dangerous URL schemes, and
// CSS remote-load/script directives while preserving safe email formatting.
func sanitizeMailHTML(raw string) string {
	if raw == "" {
		return ""
	}
	bodyCtx := &html.Node{
		Type:     html.ElementNode,
		DataAtom: atom.Body,
		Data:     "body",
	}
	nodes, err := html.ParseFragment(strings.NewReader(raw), bodyCtx)
	if err != nil {
		return html.EscapeString(raw)
	}
	var out strings.Builder
	out.Grow(len(raw))
	for _, node := range nodes {
		writeSanitizedMailNode(&out, node)
	}
	return out.String()
}

func writeSanitizedMailNode(out *strings.Builder, node *html.Node) {
	if node == nil {
		return
	}
	switch node.Type {
	case html.TextNode:
		out.WriteString(html.EscapeString(node.Data))
	case html.ElementNode:
		// Foreign-namespace nodes (SVG, MathML) are dropped outright to prevent namespace mXSS.
		if node.Namespace != "" {
			return
		}
		tag := strings.ToLower(node.Data)
		if _, drop := dropMailSubtreeTags[tag]; drop {
			return
		}
		if tag == "style" {
			var css strings.Builder
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				if child.Type == html.TextNode {
					css.WriteString(child.Data)
				}
			}
			if safeCSS := sanitizeMailStyleBlock(css.String()); safeCSS != "" {
				out.WriteString("<style>")
				out.WriteString(safeCSS)
				out.WriteString("</style>")
			}
			return
		}
		if _, allowed := allowedMailHTMLTags[tag]; !allowed {
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				writeSanitizedMailNode(out, child)
			}
			return
		}
		out.WriteByte('<')
		out.WriteString(tag)
		writeSanitizedMailAttrs(out, tag, node.Attr)
		out.WriteByte('>')
		if _, isVoid := voidMailHTMLTags[tag]; isVoid {
			return
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			writeSanitizedMailNode(out, child)
		}
		out.WriteString("</")
		out.WriteString(tag)
		out.WriteByte('>')
	default:
		// Drop CommentNode, DoctypeNode, RawNode, etc.
	}
}

func writeSanitizedMailAttrs(out *strings.Builder, tag string, attrs []html.Attribute) {
	seen := make(map[string]struct{}, len(attrs))
	for _, attr := range attrs {
		if attr.Namespace != "" {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(attr.Key))
		if key == "" || strings.HasPrefix(key, "on") {
			continue
		}
		if _, dup := seen[key]; dup {
			continue
		}
		val, ok := sanitizeMailAttrValue(tag, key, attr.Val)
		if !ok {
			continue
		}
		seen[key] = struct{}{}
		out.WriteByte(' ')
		out.WriteString(key)
		out.WriteString(`="`)
		out.WriteString(html.EscapeString(val))
		out.WriteByte('"')
	}
}

func sanitizeMailAttrValue(tag, key, raw string) (string, bool) {
	switch key {
	case "href":
		if tag != "a" {
			return "", false
		}
		if !isSafeMailHref(raw) {
			return "", false
		}
		return strings.TrimSpace(raw), true
	case "cite":
		if tag != "blockquote" && tag != "q" {
			return "", false
		}
		if !isSafeMailHref(raw) {
			return "", false
		}
		return strings.TrimSpace(raw), true
	case "src":
		if tag != "img" {
			return "", false
		}
		if !isSafeMailImgSrc(raw) {
			return "", false
		}
		return strings.TrimSpace(raw), true
	case "style":
		cleaned := sanitizeMailInlineStyle(raw)
		if cleaned == "" {
			return "", false
		}
		return cleaned, true
	case "target":
		if tag != "a" {
			return "", false
		}
		v := strings.ToLower(strings.TrimSpace(raw))
		if v == "_blank" || v == "_self" {
			return v, true
		}
		return "", false
	}
	if _, ok := globalMailHTMLAttrs[key]; ok {
		return raw, true
	}
	if allowed, exists := tagMailHTMLAttrs[tag]; exists {
		if _, ok := allowed[key]; ok {
			return raw, true
		}
	}
	return "", false
}

func hasASCIIControl(value string) bool {
	for i := 0; i < len(value); i++ {
		b := value[i]
		if b < 0x20 || b == 0x7f {
			return true
		}
	}
	return false
}

func isSafeMailHref(raw string) bool {
	if hasASCIIControl(raw) {
		return false
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	if strings.HasPrefix(trimmed, "#") {
		return true
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	switch strings.ToLower(parsed.Scheme) {
	case "http", "https":
		return parsed.Host != ""
	case "mailto":
		return parsed.Opaque != "" || parsed.Path != ""
	default:
		return false
	}
}

func isSafeMailImgSrc(raw string) bool {
	if hasASCIIControl(raw) {
		return false
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	lower := strings.ToLower(trimmed)
	for _, prefix := range allowedMailDataImgPrefixes {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	switch strings.ToLower(parsed.Scheme) {
	case "http", "https":
		return parsed.Host != ""
	case "cid":
		return parsed.Opaque != "" || parsed.Host != "" || parsed.Path != ""
	default:
		return false
	}
}

func stripCSSComments(input string) string {
	var out strings.Builder
	out.Grow(len(input))
	for i := 0; i < len(input); {
		if i+1 < len(input) && input[i] == '/' && input[i+1] == '*' {
			end := strings.Index(input[i+2:], "*/")
			if end < 0 {
				break
			}
			i += 2 + end + 2
			continue
		}
		out.WriteByte(input[i])
		i++
	}
	return out.String()
}

func hasUnsafeCSS(value string) bool {
	if strings.ContainsAny(value, `\<>"`) {
		return true
	}
	lower := strings.ToLower(value)
	for _, token := range []string{
		"@import",
		"@charset",
		"url(",
		"image-set(",
		"expression(",
		"-moz-binding",
		"behavior",
		"javascript:",
		"vbscript:",
		"data:",
	} {
		if strings.Contains(lower, token) {
			return true
		}
	}
	return false
}

func sanitizeMailStyleBlock(raw string) string {
	cleaned := strings.TrimSpace(stripCSSComments(raw))
	if cleaned == "" {
		return ""
	}
	if strings.ContainsAny(cleaned, `<>\\`) {
		return ""
	}
	lower := strings.ToLower(cleaned)
	for _, token := range []string{
		"@import",
		"@charset",
		"url(",
		"image-set(",
		"expression(",
		"-moz-binding",
		"behavior",
		"javascript:",
		"vbscript:",
		"data:",
	} {
		if strings.Contains(lower, token) {
			return ""
		}
	}
	return cleaned
}

func sanitizeMailInlineStyle(raw string) string {
	cleaned := stripCSSComments(raw)
	if strings.TrimSpace(cleaned) == "" {
		return ""
	}
	parts := strings.Split(cleaned, ";")
	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		decl := strings.TrimSpace(part)
		if decl == "" {
			continue
		}
		colon := strings.IndexByte(decl, ':')
		if colon <= 0 {
			continue
		}
		prop := strings.TrimSpace(decl[:colon])
		val := strings.TrimSpace(decl[colon+1:])
		if prop == "" || val == "" || !isCSSPropertyName(prop) {
			continue
		}
		if hasUnsafeCSS(val) {
			continue
		}
		kept = append(kept, prop+":"+val)
	}
	return strings.Join(kept, ";")
}

func isCSSPropertyName(name string) bool {
	for i := 0; i < len(name); i++ {
		c := name[i]
		isLetter := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
		if !isLetter && c != '-' {
			return false
		}
	}
	return true
}
