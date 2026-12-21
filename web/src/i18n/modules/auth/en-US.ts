// Auth translations - English (US)
const messages = {
  // Page titles
  welcomeBack: 'Welcome back',
  signInToContinue: 'Your personal mail and your teams, with one account.',
  createAccount: 'Create your account',
  createAnAccount: 'Create an account',
  getStarted: 'It’s yours. You can join or create teams afterwards.',
  registrationDisabled: 'Registration Disabled',
  registrationDisabledMessage:
    'Registration is currently disabled for this platform. Please contact your administrator for access.',
  backToSignIn: 'Back to sign in',

  // Form labels
  email: 'Email',
  password: 'Password',
  confirmPassword: 'Confirm Password',
  fullName: 'Name',

  // Form placeholders
  enterEmail: 'Enter your email',
  enterPassword: 'Enter your password',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  passwordHint: 'At least 8 characters.',
  createPassword: 'Create a strong password',
  confirmYourPassword: 'Confirm your password',
  enterFullName: 'Enter your full name',

  // Actions
  login: 'Sign in',
  logout: 'Sign Out',
  register: 'Sign Up',
  signIn: 'Sign in',
  signUp: 'Create account',
  forgotPassword: 'Forgot password?',
  resetTitle: 'Reset your password',
  resetRequestDescription: 'We’ll email you a code that works for 30 minutes.',
  resetConfirmDescription: 'Enter the code from the email and choose a new password.',
  resetDoneDescription: 'Your password was changed. Sign in with the new password.',
  resetSendCode: 'Send code',
  resetCodeSent: 'If {email} has an account, a reset code is on its way. It expires in 30 minutes.',
  resetCode: 'Reset code',
  resetNewPassword: 'New password',
  resetSetPassword: 'Set new password',
  resetSendAgain: 'Send another code',
  resetPasswordTooShort: 'Use at least 6 characters.',
  resetPasswordMismatch: 'The passwords do not match.',
  resetTokenInvalid: 'This code is wrong, expired, or already used. Request a new one.',
  resetRequestFailed: 'The reset code could not be sent. Try again in a moment.',
  resetConfirmFailed: 'The password could not be changed. Try again in a moment.',
  verificationCode: 'Verification code',
  enterVerificationCode: 'Enter the 6-digit code',
  sendCode: 'Send code',
  resendCode: 'Resend code',
  resendCodeIn: 'Resend in {seconds}s',
  registrationCodeSent:
    'If {email} can be registered, a 6-digit code is on its way. It expires in 10 minutes.',
  registrationCodeRequestFailed: 'The code could not be sent. Try again in a moment.',
  registrationCodeRequired: 'Enter the code we emailed you.',
  registrationCodeInvalid: 'This code is wrong or already used.',
  registrationCodeExpired: 'This code has expired. Send a new one.',
  demoCredentials: 'Demo credentials',
  demoCredentialsHint: 'Use the preset login',

  // Sign in with Google
  continueWithGoogle: 'Continue with Google',
  orDivider: 'or',
  googleCancelled: 'Google sign-in was cancelled.',
  googleEmailUnverified: 'Google has not verified the email of this account. Verify it with Google, or use another account.',
  googleRegistrationClosed:
    'This Google account has no Zmail account, and sign-up is closed. Ask a team admin to invite you.',
  googleAccountUnavailable: 'This account cannot sign in. Contact your administrator.',
  googleTotpRequired:
    'This account uses an authenticator app. Sign in with your email, password, and authenticator code.',
  googleStateInvalid: 'The Google sign-in expired or was started in another browser. Try again.',
  googleNotConfigured: 'Google sign-in is not available on this site.',
  googleFailed: 'Google sign-in failed. Try again in a moment.',

  // Links
  noAccount: 'New here?',
  inviteOnly: 'No account yet? Ask a team admin to invite you.',
  hasAccount: 'Have an account?',
  rememberMe: 'Remember me',

  // Terms
  agreeToTerms: 'I agree to the',
  termsOfService: 'Terms of Service',
  and: 'and',
  privacyPolicy: 'Privacy Policy',

  // Password requirements
  passwordRequirements: 'Password requirements',
  passwordReqLength: 'At least 8 characters long',
  passwordReqCase: 'Contains uppercase and lowercase letters',
  passwordReqNumber: 'Contains at least one number',
  passwordReqSpecial: 'Contains at least one special character',

  // Validation messages
  nameRequired: 'Name is required',
  nameInvalid: 'Please enter a valid full name',
  nameMinLength: 'Name must be at least 2 characters',
  nameTooLong: 'Name is too long',
  emailRequired: 'Email is required',
  emailInvalid: 'Please enter a valid email address',
  passwordRequired: 'Password is required',
  passwordMinLength: 'Password must be at least 8 characters',
  passwordTooLong: 'Password is too long',
  passwordTooShort: 'Password is too short',
  passwordInvalid: 'Please enter a valid password',
  confirmPasswordRequired: 'Please confirm your password',
  passwordsDoNotMatch: 'Passwords do not match',
  termsRequired: 'You must accept the terms and conditions',

  // Toast messages
  loginSuccess: 'Login successful',
  loginFailed: 'Login failed',
  welcomeBackUser: 'Welcome back, {name}',
  logoutSuccess: 'Logout successful',
  logoutFailed: 'Logout failed',
  registerSuccess: 'Registration successful',
  registerFailed: 'Registration failed',
  accountCreated: 'Account created, signing in...',
  accountDisabled: 'This account is disabled',
  emailAlreadyExists: 'An account with this email already exists',
  invalidCredentials: 'Invalid email or password',
  totpRequired: 'Enter the 6-digit code from your authenticator app.',
  totpInvalid: 'That code is wrong or was already used. Try the next code.',
  totpCode: 'Authenticator code',
  totpCodeHint: 'Lost your phone? Enter one of your recovery codes instead.',
  totpBack: 'Use a different account',

  // Social login
  signInWithGoogle: 'Sign in with Google',
  signInWithApple: 'Sign in with Apple',
  signInWithGithub: 'Sign in with GitHub',
  signUpWithGoogle: 'Sign up with Google',
  signUpWithApple: 'Sign up with Apple',
  signUpWithGithub: 'Sign up with GitHub',
} as const;

export default messages;
export type AuthMessages = typeof messages;
