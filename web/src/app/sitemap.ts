import { MetadataRoute } from 'next';
import { env } from '@/config/env';
import { ROUTES } from '@/constants/routes';
import { templateCatalog } from '@/features/mailbox/utils/template-gallery/catalog';

const BASE_URL = env.NEXT_PUBLIC_APP_URL;

export default function sitemap(): MetadataRoute.Sitemap {
  const routes = [
    '',
    '/docs',
    ROUTES.SITE.TEMPLATES,
    ...templateCatalog.map(({ slug }) => `${ROUTES.SITE.TEMPLATES}/${slug}`),
    '/pricing',
    '/login',
    '/register',
    '/console',
  ].map(route => ({
    url: `${BASE_URL}${route}`,
    lastModified: new Date(),
    changeFrequency: 'monthly' as const,
    priority: 0.8,
  }));

  return routes;
}
