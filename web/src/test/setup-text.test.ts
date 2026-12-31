import { describe, expect, it } from 'vitest';

import {
  handoffMailto,
  nameServersHandoff,
  plainDnsText,
  recordsHandoff,
} from '@/features/mailbox/utils/dns-handoff';
import { readPastedRoster } from '@/features/mailbox/utils/roster-csv';
import { rosterIssues, sharedNames } from '@/features/mailbox/utils/setup-roster';
import { ownDNSRecords } from '@/test/fixtures/mail-setup';

const copy = {
  intro: 'Please add these. Don’t remove the existing MX records yet.',
  type: 'Type',
  host: 'Host',
  value: 'Value',
  priority: 'Priority',
  current: 'Now',
  changeTo: 'Change to',
  editNote: 'Edit the existing record.',
  hostNote: '@ is the domain itself.',
  contact: 'Ask Ada, ada@example.com.',
};

function read(text: string) {
  const result = readPastedRoster(text, 'acme.example');
  if (!result.ok) throw new Error(result.error);
  return result.rows.map(({ email, name, role, mailbox }) => ({ email, name, role, mailbox }));
}

describe('the text for the colleague who manages DNS', () => {
  it('lists what is left, with the priority, and who to ask', () => {
    const [ownership, ...rest] = ownDNSRecords();
    const text = recordsHandoff([{ ...ownership!, status: 'ok' }, ...rest], copy);
    expect(text).toContain('Don’t remove the existing MX records yet.');
    expect(text).not.toContain('_zmail-verify');
    expect(text).toContain('1. Type: MX\n   Host: @\n');
    expect(text).toContain('   Priority: 10');
    expect(text.trimEnd().endsWith('Ask Ada, ada@example.com.')).toBe(true);
  });

  it('shows a changed record as an edit and keeps foreign DNS text on its line', () => {
    const spf = ownDNSRecords()[7]!;
    const text = recordsHandoff(
      [
        {
          ...spf,
          status: 'conflict',
          found: 'v=spf1 ~all\r\n9. Type: A\u202e',
          content: 'v=spf1 include:amazonses.com ~all',
        },
      ],
      copy
    );
    expect(text).toContain('   Now: v=spf1 ~all  9. Type: A\n');
    expect(text).toContain('   Change to: v=spf1 include:amazonses.com ~all');
    expect(text).toContain('Edit the existing record.');
    expect(plainDnsText(`a${'b'.repeat(5_000)}`)).toHaveLength(2_048);
  });

  it('passes on the two name servers', () => {
    expect(
      nameServersHandoff(['ada.ns.example', 'bob.ns.example'], { intro: 'Hi', contact: '' })
    ).toBe('Hi\n\nada.ns.example\nbob.ns.example\n');
  });

  it('opens a mail draft only while it fits a link', () => {
    expect(handoffMailto('DNS\r\nBcc: x', 'one\ntwo')).toBe(
      'mailto:?subject=DNS%20%20Bcc%3A%20x&body=one%0D%0Atwo'
    );
    expect(handoffMailto('DNS', 'x'.repeat(3_000))).toBeNull();
  });
});

describe('a pasted list of people', () => {
  it('reads emails alone, commas, tabs, and names in any script', () => {
    expect(
      read(
        'alice+news@example.com\nBob Li, bob@example.org, robert\n王芳\tfang@example.net\tfang\n\n李雷，lei@example.net，lei'
      )
    ).toEqual([
      { email: 'alice+news@example.com', name: '', role: '', mailbox: 'alice' },
      { email: 'bob@example.org', name: 'Bob Li', role: '', mailbox: 'robert' },
      { email: 'fang@example.net', name: '王芳', role: '', mailbox: 'fang' },
      { email: 'lei@example.net', name: '李雷', role: '', mailbox: 'lei' },
    ]);
  });

  it('takes an address on the domain as the new one when there is another', () => {
    expect(read('Mia, mia@acme.example, mia.s@example.com')).toEqual([
      { email: 'mia.s@example.com', name: 'Mia', role: '', mailbox: 'mia' },
    ]);
    expect(read('Mia Stone <mia.s@example.com>')[0]).toMatchObject({
      email: 'mia.s@example.com',
      name: 'Mia Stone',
    });
  });

  it('keeps reading a roster file with its header and roles', () => {
    expect(read('email,name,role,mailbox\nbob@example.org,Bob,admin,')).toEqual([
      { email: 'bob@example.org', name: 'Bob', role: 'admin', mailbox: 'bob' },
    ]);
  });

  it('refuses nothing at all and more than 500 people', () => {
    expect(readPastedRoster(' \n', 'acme.example')).toEqual({ ok: false, error: 'empty' });
    const many = Array.from({ length: 501 }, (_, index) => `p${index}@example.com`).join('\n');
    expect(readPastedRoster(many, 'acme.example')).toEqual({ ok: false, error: 'too_many_rows' });
  });

  it('points out what has to be fixed', () => {
    const result = readPastedRoster(
      'mia@acme.example\nno email here\nbob@example.org\nbob@example.net\nann@example.org, ba d',
      'acme.example'
    );
    if (!result.ok) throw new Error(result.error);
    expect(rosterIssues(result.rows, 'acme.example')).toEqual([
      'unreachable',
      'missingEmail',
      null,
      'duplicate',
      'badAddress',
    ]);
  });

  it('collects the shared addresses once each', () => {
    expect(sharedNames(['support'], 'Billing, jobs support', new Set(['jobs']))).toEqual({
      names: ['support', 'billing'],
      invalid: null,
    });
    expect(sharedNames([], 'no!pe', new Set()).invalid).toBe('no!pe');
  });
});
