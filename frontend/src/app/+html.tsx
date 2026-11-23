import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

// Web-only root HTML used during static rendering. Runs in Node.js only.
// NOT used while app.json has `web.output: "single"` (the SPA mode this app ships in, so deep links
// and reloads on /trips/{id} work behind a catch-all rewrite to index.html, see vercel.json): then
// the page title comes from `expo.web.name` and the HTML shell from Expo. Kept for a return to
// `static` output.
export default function Root({ children }: PropsWithChildren) {
  const { headNodes, bodyNodes, htmlAttributes, bodyAttributes } = useServerDocumentContext();

  return (
    <html lang="en" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>TripSync | Plan together. Travel better.</title>
        <ScrollViewStyleReset />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}
