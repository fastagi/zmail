/** Browser-safe auth navigation and route ownership. */
export const authConfig = {
  routes: {
    login: '/login',
    register: '/register',
    forgotPassword: '/forgot-password',
    afterLogin: '/console',
    /** The first-run page a new account starts on. */
    afterRegister: '/welcome',
    afterLogout: '/login',
  },

  protectedRoutes: ['/console', '/styleguide', '/i18n-test'] as const,
  publicOnlyRoutes: ['/login', '/register', '/forgot-password'] as const,
} as const;
