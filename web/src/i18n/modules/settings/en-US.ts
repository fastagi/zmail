const messages = {
  title: 'Settings',
  profile: {
    title: 'Profile',
    description: 'Your name is shown to teammates in the console and in invitations.',
    name: 'Name',
    email: 'Sign-in email',
    emailHint: 'The email you sign in with cannot be changed here.',
    submit: 'Save profile',
    saved: 'Profile saved',
    errors: {
      required: 'Enter your name.',
      sessionEnded: 'Your session has ended. Sign in again to update your profile.',
      failed: 'The profile could not be saved. Try again.',
    },
  },
  tabs: {
    organizations: 'Organizations',
    notifications: 'Notifications',
    profile: 'Profile',
    preferences: 'Preferences',
    api: 'API',
    security: 'Security',
    mailClients: 'Mail apps',
  },
  security: {
    passwordTitle: 'Change password',
    passwordDescription:
      'Changing your password signs you out on every device, this one included. Sign in again with the new password afterwards.',
    currentPassword: 'Current password',
    newPassword: 'New password',
    newPasswordHint: '6 to 50 characters, different from the current password.',
    confirmPassword: 'Confirm new password',
    submit: 'Change password',
    changed: 'Password changed. Every session has been signed out; sign in with your new password.',
    errors: {
      currentRequired: 'Enter your current password.',
      currentIncorrect: 'The current password is incorrect.',
      newLength: 'Use 6 to 50 characters.',
      newUnchanged: 'Choose a password different from the current one.',
      newInvalid:
        'This password cannot be used. Use 6 to 50 characters that differ from the current password.',
      mismatch: 'The passwords do not match.',
      sessionEnded: 'Your session has ended. Sign in again to change your password.',
      rateLimited: 'Too many attempts. Wait a moment and try again.',
      failed: 'The password could not be changed. Try again.',
    },
    twoFactor: {
      title: 'Two-factor sign-in',
      description:
        'After you turn this on, signing in also needs a 6-digit code from an authenticator app such as Google Authenticator, 1Password, or Microsoft Authenticator.',
      loadError: 'Two-factor sign-in could not be loaded.',
      unavailable: 'Two-factor sign-in is not available on this server yet.',
      on: 'On',
      off: 'Off',
      enabledSince: 'On since {date}. {count} recovery codes left.',
      start: 'Set up authenticator app',
      stepAdd:
        'Add this account to your authenticator app. On this device you can open the link; elsewhere, enter the key manually.',
      openApp: 'Open in authenticator app',
      secretLabel: 'Setup key',
      copySecret: 'Copy key',
      copied: 'Key copied',
      stepConfirm: 'Enter the 6-digit code the app shows to finish.',
      code: 'Authenticator code',
      confirm: 'Turn on',
      cancel: 'Cancel',
      enabled: 'Two-factor sign-in is on.',
      recoveryTitle: 'Save your recovery codes',
      recoveryDescription:
        'Each code signs you in once if you lose your phone. They are shown only now; store them somewhere safe.',
      copyRecovery: 'Copy codes',
      recoveryCopied: 'Recovery codes copied',
      recoveryDone: 'I saved these codes',
      disableTitle: 'Turn off two-factor sign-in',
      disableCode: 'Authenticator or recovery code',
      disable: 'Turn off',
      disabled: 'Two-factor sign-in is off.',
      errors: {
        codeRequired: 'Enter a code.',
        codeInvalid: 'That code is wrong or was already used. Try the next code.',
        alreadyEnabled: 'Two-factor sign-in is already on. Refresh the page.',
        sessionEnded: 'Your session has ended. Sign in again.',
        rateLimited: 'Too many attempts. Wait a moment and try again.',
        failed: 'Something went wrong. Try again.',
      },
    },
  },
  api: {
    title: 'API settings',
    description:
      'Keys let your own code send and read mail as you. Each key only does what you allow.',
    create: 'Create key',
    loading: 'Loading API keys...',
    loadErrorTitle: 'Unable to load API keys',
    loadError: 'The API key service is temporarily unavailable.',
    retry: 'Retry',
    emptyTitle: 'No API keys',
    emptyDescription:
      'Create one to send your first email from code. A new key is shown only once.',
    columns: {
      name: 'Name',
      scopes: 'Permissions',
      status: 'Status',
      lastUsed: 'Last used',
      actions: 'Actions',
    },
    status: {
      active: 'Active',
      expired: 'Expired',
      revoked: 'Revoked',
    },
    noScopes: 'No permissions',
    mode: { live: 'Live', test: 'Test' },
    neverUsed: 'Never',
    revoke: 'Revoke',
    createTitle: 'Create API key',
    createDescription: 'Name the key and choose what it can do. The key is shown only once.',
    name: 'Name',
    namePlaceholder: 'For example: deployment automation',
    purpose: 'What is this key for?',
    purposes: {
      send: {
        label: 'Send mail',
        description: 'The usual first key: send email from mailboxes you may send from.',
      },
      sendRead: {
        label: 'Send mail and check status',
        description: 'Also look up sent messages and whether they were delivered.',
      },
      custom: {
        label: 'Custom',
        description: 'Choose the permissions one by one.',
      },
    },
    scopes: 'Permissions',
    scopesHint: 'Give each key only what it needs. You can create more keys later.',
    scopeOptions: {
      send: {
        label: 'Send mail',
        description: 'Send email from mailboxes you are allowed to send from.',
      },
      read: {
        label: 'Read sent mail',
        description: 'Look up messages sent from your mailboxes and their delivery status.',
      },
      transactional: {
        label: 'Transactional mail',
        description: 'Send templated system email such as sign-up codes and notifications.',
      },
      agent: {
        label: 'AI agent',
        description:
          'Read new mail and draft replies in mailboxes that grant this key agent access.',
      },
      templatesCreate: {
        label: 'Create mail templates',
        description:
          'Let an AI tool save organization templates for people to review. It cannot send, edit, or delete.',
      },
    },
    expiresAt: 'Expiry',
    expiry: {
      d30: '30 days',
      d90: '90 days',
      never: 'Never',
      custom: 'Custom date',
      date: 'Expiry date',
    },
    restriction: {
      title: 'Limits (optional)',
      organization: 'Use only in one organization',
      organizationHint:
        'A limited key works only in the organization you pick, and your code no longer has to send the Organization-Id header.',
      anyOrganization: 'Any organization I belong to',
      organizationsLoading: 'Loading your organizations...',
      organizationsError:
        'Your organizations could not be loaded, so this key cannot be limited right now.',
      domains: 'Send only from these domains',
      domainsHint:
        'Leave all unchecked to send from any domain of this organization. Email from any other domain is refused.',
      domainsLoading: 'Loading domains...',
      domainsError: 'Domains could not be loaded. You can still limit the key to the organization.',
      domainsEmpty: 'This organization has no domains to send from yet.',
      onlyOrganization: 'Only in {organization}',
      unknownOrganization: 'organization #{id}',
      onlyDomains: 'Sends only from {domains}',
    },
    errors: {
      nameRequired: 'Enter a name of up to 100 characters.',
      scopeRequired: 'Choose at least one permission.',
      expiryRequired: 'Choose an expiry date.',
      expiryPast: 'Choose a time in the future.',
    },
    invalidForm: 'Check the name and expiry.',
    createError: 'The API key could not be created. Try again.',
    createdSuccess: 'API key created',
    secretTitle: 'Save your API key',
    secretDescription: 'The plaintext value cannot be viewed after this dialog closes.',
    secretWarningTitle: 'Shown once',
    secretWarning: 'Store this key in a secure credential manager now.',
    plaintextKey: 'API key',
    copy: 'Copy key',
    copied: 'API key copied',
    copyError: 'Copy failed. Select the key manually.',
    secretSaved: 'I have stored this key safely',
    secretCloseBlocked: 'Copy the key, or confirm you have stored it, before closing.',
    done: 'Done',
    cancel: 'Cancel',
    revokeLabel: 'Revoke {name}',
    revokeTitle: 'Revoke API key',
    revokeDescription:
      'Revoke {name} ({prefix})? Code using it stops working at once, and this cannot be undone. Create a new key first when rotating.',
    revokedSuccess: 'API key revoked',
    revokeError: 'The API key could not be revoked. Try again.',
    quickStart: {
      title: 'Send your first email',
      description:
        'Run this with a key that can send mail. Replace {placeholder} with your key; it is filled in for you right after you create one.',
      secretDescription:
        'Your new key is already filled in. Copy, run, and the message lands in your inbox.',
      from: 'Send from',
      fromHint: '"from" must be a mailbox you may send from: {from}.',
      organizationHeader:
        'says which organization the key acts in ({organization}). A key belongs to you, so one key works in every organization you are a member of.',
      boundOrganization:
        'This key only works in {organization}, so the example sends no Organization-Id header.',
      noAllowedSender:
        'This key only sends from {domains}, and you have no mailbox there yet. Change "from" to an address on one of those domains before running it.',
      recipientHint: 'The example sends to you. Every message it sends shows up in',
      emailLog: 'Emails',
      language: 'Language',
      samples: 'Code sample',
      copy: 'Copy',
      copied: 'Code copied',
      copyError: 'Copy failed. Select the code manually.',
      samplesUnavailable:
        'Code samples are temporarily unavailable: the API address for this site could not be determined.',
      originDevHint:
        "Development only: {name} is not set, so the sample uses this site's address. Set it to the public API origin before deploying.",
      noOrganizationTitle: 'Create an organization first',
      noOrganizationDescription:
        "Mail is sent from an organization's mailboxes. Create an organization, add a mailbox, then come back for your key.",
      createOrganization: 'Create organization',
      noMailboxTitle: 'No mailbox to send from',
      noMailboxManager:
        'You have no mailbox in {organization} you can send from yet. Create one, then come back here for a ready-to-run example.',
      noMailboxMember:
        'You have no mailbox in {organization} you can send from yet. Ask an owner or admin of {organization} to give you one.',
      createMailbox: 'Create mailbox',
    },
  },
  mailClients: {
    title: 'Mail apps',
    description:
      "Read and send your Zmail mail in Apple Mail, Outlook, Thunderbird, or your phone's mail app. Each device gets its own password, so you can remove one without touching the others.",
    server: {
      title: 'Server settings',
      description: 'Enter these in your mail app when you add the account by hand.',
      incoming: 'Incoming mail (IMAP)',
      host: 'Server',
      port: 'Port',
      security: 'Security',
      securityValue: 'SSL/TLS',
      username: 'Username',
      usernameValue: 'Your full Zmail address, such as you@acme.zmail.im',
      copyAddress: 'Copy {address}',
      password: 'Password',
      passwordValue: 'A mail client password from below, never your account password',
      copyHost: 'Copy server',
      copyPort: 'Copy port',
      copied: 'Copied',
      copyError: 'Copying failed. Select the text and copy it yourself.',
      outgoing: 'Outgoing mail (SMTP)',
      starttlsPort: 'Or port (STARTTLS)',
      copyStarttlsPort: 'Copy STARTTLS port',
      sameSignIn:
        'The same username and password as incoming mail. Turn on authentication for the outgoing server.',
    },
    access: {
      unavailable: 'Mail apps are not set up on this Zmail server yet. Ask whoever runs it.',
      organization_disabled: 'An owner or admin turned off mail app access for this organization.',
      feature_not_granted:
        'An owner or admin has not given you mail apps in this organization. Ask them to grant it.',
    },
    devices: {
      title: 'My mail client passwords',
      description: 'One per device. Revoking a password signs that device out within a minute.',
      count: '{count} of {limit} devices',
      add: 'Add device',
      loading: 'Loading devices…',
      loadError: 'Your devices could not be loaded.',
      retry: 'Retry',
      emptyTitle: 'No devices yet',
      emptyDescription: 'Add a device to get a password for the mail app on it.',
      hint: 'Ends in {hint}',
      created: 'Added {date}',
      lastUsed: 'Last used {time}',
      neverUsed: 'Not used yet',
      scopes: {
        imap: 'IMAP',
        smtp: 'SMTP',
      },
      revoke: 'Revoke',
      revokeLabel: 'Revoke {name}',
      revokeTitle: 'Revoke this password?',
      revokeDescription:
        '{name} stops getting mail at once. To use it again, add the device again and enter the new password.',
      cancel: 'Cancel',
      revoked: 'Password revoked',
      revokeError: 'The password could not be revoked. Try again.',
    },
    create: {
      title: 'Add a device',
      description: 'You get a password to enter in the mail app on this device.',
      name: 'Device name',
      namePlaceholder: "For example, Alice's iPhone",
      access: 'Access',
      imap: 'Read mail (IMAP)',
      smtp: 'Send mail (SMTP)',
      currentPassword: 'Your account password',
      currentPasswordHint:
        'A mail client password skips two-factor sign-in, so confirm it is you first.',
      totp: 'Authenticator code',
      totpHint: 'A code from your authenticator app, or a recovery code.',
      submit: 'Create password',
      cancel: 'Cancel',
      errors: {
        nameRequired: 'Enter a device name of at most 64 characters.',
        scopeRequired: 'Choose at least one kind of access.',
        passwordRequired: 'Enter your account password.',
        passwordWrong: 'That password is incorrect.',
        totpRequired: 'Enter the code from your authenticator app.',
        totpWrong: 'That code is incorrect or already used.',
        rateLimited: 'Too many attempts. Try again in a few minutes.',
        limitReached: 'You already have 20 devices. Revoke one first.',
        disabled: 'Mail app access is off for this organization.',
        failed: 'The password could not be created. Try again.',
      },
    },
    secret: {
      title: 'Password for {name}',
      description:
        'Enter it in the mail app as the password, with your Zmail address as the username.',
      label: 'Mail client password',
      warning: 'Copy it now. It will not be shown again after you close this dialog.',
      copy: 'Copy password',
      copied: 'Password copied',
      copyError: 'Copying failed. Select the password and copy it yourself.',
      done: 'Done',
    },
    organization: {
      title: 'Organization settings',
      description:
        'Turned off, nobody in this organization can sign in from a mail app, and members cannot add devices. Existing passwords are kept.',
      toggle: 'Allow members to use mail apps',
      saved: 'Saved',
      saveError: 'The setting could not be saved. Try again.',
    },
    guides: {
      title: 'Set up your mail app',
      description:
        'Choose your app. Use the server settings above and a password made for this device.',
      notes: {
        ios: 'On iPhone and iPad, new mail arrives when the app fetches it; real-time push is not available.',
        outlook:
          "The new Outlook syncs through Microsoft's cloud, which keeps a copy of your mail.",
        shared: 'Shared mailboxes appear under Shared/ and are read only for now.',
        sending:
          'To send, enter the outgoing server above with port 465 and SSL/TLS (or 587 with STARTTLS). Mail goes out from the address in From, which must be a mailbox you may send from.',
      },
      clients: {
        ios: {
          name: 'iPhone / iPad',
          step1:
            'Open Settings › Apps › Mail › Mail Accounts › Add Account › Other › Add Mail Account.',
          step2:
            'Enter your name, your Zmail address, and the mail client password, then tap Next.',
          step3:
            'Choose IMAP. Under Incoming Mail Server enter the server above; repeat your address as the user name.',
          step4: 'Tap Next and Save. Leave SSL on, with port 993.',
        },
        mac: {
          name: 'Mac Mail',
          step1: 'Open Mail › Add Account › Other Mail Account, then click Continue.',
          step2: 'Enter your name, your Zmail address, and the mail client password.',
          step3: 'When Mail asks, choose IMAP and enter the server above for incoming mail.',
          step4: 'Click Sign In. Mail uses SSL on port 993.',
        },
        outlook: {
          name: 'Outlook',
          step1: 'Choose Add account, enter your Zmail address, and open Advanced options.',
          step2: 'Choose to set up the account manually, then IMAP.',
          step3: 'Enter the server above, port 993, and SSL/TLS for incoming mail.',
          step4: 'Enter the mail client password and connect.',
        },
        thunderbird: {
          name: 'Thunderbird',
          step1: 'Open Account Settings › Account Actions › Add Mail Account.',
          step2: 'Enter your name, your Zmail address, and the mail client password.',
          step3:
            'Choose Configure manually. Incoming: IMAP, the server above, port 993, SSL/TLS, normal password.',
          step4: 'Click Done.',
        },
        android: {
          name: 'Android (Gmail, Samsung)',
          step1:
            'In Gmail open Settings › Add account › Other; in Samsung Email choose Add account › Manual setup.',
          step2: 'Enter your Zmail address and choose Personal (IMAP).',
          step3: 'Enter the mail client password, then the server above with port 993 and SSL/TLS.',
          step4: 'Finish the setup and choose how often to sync.',
        },
        foxmail: {
          name: 'Foxmail',
          step1:
            'Open Settings › Accounts › New, enter your Zmail address and the mail client password.',
          step2: 'Choose Manual settings and IMAP.',
          step3: 'Enter the server above, port 993, and turn on SSL.',
          step4: 'Click Create.',
        },
      },
    },
  },
} as const;

export default messages;
export type SettingsMessages = typeof messages;
