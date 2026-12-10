import { AuthGuard } from '@/features/auth/components/auth-guard';
import { Toaster } from '@/components/ui/sonner';
import { resolveAuthBootstrap } from '@/features/auth/server/bootstrap';
import { AuthenticatedProviders } from '@/providers/authenticated-providers';

/**
 * Protected layout for authenticated routes.
 */
export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const bootstrap = await resolveAuthBootstrap();

  return (
    <AuthenticatedProviders bootstrap={bootstrap}>
      <AuthGuard>{children}</AuthGuard>
      {/* Below the 64px console header, so a toast never covers its notification and account controls. */}
      <Toaster richColors position="top-right" offset={{ top: 72 }} />
    </AuthenticatedProviders>
  );
}
