import { describe, expect, it } from 'vitest';

import {
  parseTemplate,
  renderTemplate,
  templateFallbacks,
  templateVariables,
} from '@/features/mailbox/utils/template-render';

/** The same cases as the API's renderer tests, so the editor preview matches what is sent. */
describe('template renderer', () => {
  it('accepts placeholders and rejects typos', () => {
    for (const source of [
      '',
      'plain',
      'Hi {{name}}',
      'Hi {{ name }}!',
      '{{name|there}}',
      '{{ name | dear customer }}',
      '{{first_name}} {{last_name}}',
      'a {single} brace and }} alone',
      '{{name|}}',
    ]) {
      expect(parseTemplate(source), source).not.toBeNull();
    }
    for (const source of [
      '{{',
      'Hi {{name',
      '{{}}',
      '{{ }}',
      '{{1st}}',
      '{{first-name}}',
      '{{na me}}',
      '{{a{{b}}',
      '{{name\n}}',
      '{{_hidden}}',
      `{{${'a'.repeat(65)}}}`,
      `{{name|${'x'.repeat(501)}}}`,
    ]) {
      expect(parseTemplate(source), source).toBeNull();
    }
  });

  it('reports each variable with a fallback only when every use has one', () => {
    expect(
      templateFallbacks({
        subject: '{{first_name|there}} {{code}}',
        html: '{{code|NONE}} {{ends|Friday}} {{ends|Sunday}}',
        text: '{{first_name|you}}',
      })
    ).toEqual([
      { name: 'code', fallback: null },
      { name: 'ends', fallback: 'Friday' },
      { name: 'first_name', fallback: 'there' },
    ]);
    expect(templateFallbacks({ subject: '{{bad', html: '', text: '' })).toBeNull();
  });

  it('fills, escapes, and reports missing variables like the API', () => {
    const source = {
      subject: 'Hi {{ name }}, about {{topic}}',
      html: '<p>{{name|there}} &mdash; {{code}}</p>',
      text: 'Hello {{name|there}}, code {{code}}',
    };
    expect(templateVariables(source)).toEqual(['code', 'name', 'topic']);

    const rendered = renderTemplate(source, {
      name: 'Ann <script>"x"</script>',
      topic: 'line one\nline two',
      code: 'A&B',
    });
    expect(rendered).toEqual({
      subject: 'Hi Ann <script>"x"</script>, about line one line two',
      html: '<p>Ann &lt;script&gt;&#34;x&#34;&lt;/script&gt; &mdash; A&amp;B</p>',
      text: 'Hello Ann <script>"x"</script>, code A&B',
      variables: ['code', 'name', 'topic'],
      missing: [],
    });

    const fallback = renderTemplate(source, { name: '' });
    expect(fallback?.html).toBe('<p>there &mdash; </p>');
    expect(fallback?.missing).toEqual(['code', 'name', 'topic']);
    expect(renderTemplate({ ...source, text: 'Hi {{name' }, {})).toBeNull();
  });

  it('neutralizes dangerous URL schemes substituted into HTML href/src attributes (ZMAIL-32)', () => {
    const source = {
      subject: 'Link',
      html: '<a href="{{cta}}">Go</a><a href="{{unsub}}">Unsub</a><img src="{{img}}">',
      text: '{{cta}}',
    };
    const bad = renderTemplate(source, {
      cta: 'javascript:alert(1)',
      unsub: '#unsubscribe',
      img: 'data:image/svg+xml,<svg/>',
    });
    expect(bad?.html).toBe('<a href="">Go</a><a href="#unsubscribe">Unsub</a><img src="">');

    const good = renderTemplate(source, {
      cta: 'https://example.com/go',
      unsub: 'mailto:help@example.com',
      img: 'https://cdn.example/logo.png',
    });
    expect(good?.html).toBe(
      '<a href="https://example.com/go">Go</a><a href="mailto:help@example.com">Unsub</a><img src="https://cdn.example/logo.png">'
    );

    const spacedAndUnquoted = {
      subject: 'Link',
      html: '<a href=" {{cta}}">A</a><a href={{cta}}>B</a><img src=" {{img}}"><img src={{img}}>',
      text: '',
    };
    expect(
      renderTemplate(spacedAndUnquoted, {
        cta: 'javascript:alert(1)',
        img: 'data:image/svg+xml,<svg/>',
      })?.html
    ).toBe('<a href=" ">A</a><a href=>B</a><img src=" "><img src=>');
    expect(
      renderTemplate(spacedAndUnquoted, {
        cta: 'https://example.com/ok',
        img: 'https://cdn.example/ok.png',
      })?.html
    ).toBe(
      '<a href=" https://example.com/ok">A</a><a href=https://example.com/ok>B</a><img src=" https://cdn.example/ok.png"><img src=https://cdn.example/ok.png>'
    );
  });
});
