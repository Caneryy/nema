This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Link previews (Open Graph and X cards)

Every page (`/`, `/app`, `/transparency`) sets title, description, canonical URL, Open Graph and `summary_large_image` Twitter tags from `src/lib/seo.ts`. All of them point at one generated image, `GET /og` (`src/app/og/route.tsx`, rendered with `ImageResponse`), showing the current net APY and vault total.

- Origin: set `NEXT_PUBLIC_SITE_URL` (for example `https://nema.example`). Without it the app uses `VERCEL_PROJECT_PRODUCTION_URL`, then `http://localhost:3000`.
- Freshness: the image answers `Cache-Control: public, s-maxage=300, stale-while-revalidate=60`, so a figure is at most about 5 minutes old (plus the 10 s in-process vault cache), and up to 1 more minute while a stale copy refreshes. Platforms keep their own copies (X, Slack and LinkedIn often hours or days); use their validators to refresh.
- Fallback: if the chain cannot be read within 4 s, or a figure is not a sane value, the image drops that figure. With none left it is a neutral card with no numbers, still `200 image/png`, cached for 30 s only.
- Data: public vault totals only; no wallet or user data, no secrets.

Check it locally:

```bash
npm run build && npm start            # or: npm run dev
curl -s localhost:3000/app | grep -o '<meta property="og:[^>]*>\|<meta name="twitter:[^>]*>\|<link rel="canonical"[^>]*>'
curl -sD - -o /tmp/og.png localhost:3000/og | grep -i 'cache-control\|content-type'
file /tmp/og.png                      # PNG image data, 1200 x 630
npm test                              # metadata, formatting and image-route tests
```

After deploying, paste a page URL into the [X Card Validator](https://cards-dev.x.com/validator), the [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) and LinkedIn's [Post Inspector](https://www.linkedin.com/post-inspector/) to see the platform's own render.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
