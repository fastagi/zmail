/** Stands in when the member has no mailbox to send from. */
const exampleSender = 'hello@mail.example.com';

/** The body of `POST /v1/outbound-mail-messages` for a saved template, with its sample values. */
export function apiExample({
  from,
  templateId,
  variables,
  samples,
}: {
  from: string | undefined;
  templateId: number;
  variables: readonly string[];
  samples: Readonly<Record<string, string>>;
}): string {
  return JSON.stringify(
    {
      from: from ?? exampleSender,
      to: ['recipient@example.com'],
      template: {
        id: templateId,
        // A variable left empty would be refused, so one without a sample shows its own name.
        variables: Object.fromEntries(variables.map(name => [name, samples[name] || name])),
      },
    },
    null,
    2
  );
}
