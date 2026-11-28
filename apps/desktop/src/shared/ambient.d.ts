declare module '*.css' {}

declare namespace NodeJS {
  interface Process {
    defaultApp?: boolean;
  }
}
