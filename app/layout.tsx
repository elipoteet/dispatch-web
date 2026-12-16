import type { Metadata } from "next";
import "./globals.css";
import "./research-file.css";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { AuthModalProvider } from "@/components/auth/AuthModalContext";
import { AuthModal } from "@/components/auth/AuthModal";
import { Masthead } from "@/components/layout/Masthead";
import { TopNav } from "@/components/layout/TopNav";
import { Footer } from "@/components/layout/Footer";

const SITE_NAME = "The Dispatch";
// The title a page without its own gets (About, Give, the 404), and
// the one shared links show. Was "Equity Research", from the retired memo.
const SITE_TITLE = `${SITE_NAME} — Free research on every U.S. public company`;
const SITE_DESCRIPTION =
  "A free research file on every U.S. public company, read from its SEC filings: ten years of financials, what stands out, and its price history. No ratings, no verdicts.";

export const metadata: Metadata = {
  metadataBase: new URL("https://www.dispatchresearch.com"),
  title: {
    default: SITE_TITLE,
    template: `%s — ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    siteName: SITE_NAME,
    url: "/",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

// Sets data-theme before first paint so there's no light/dark flash. A
// visitor who has used the toggle gets their choice (localStorage); everyone
// else starts in dark mode (since 16 December 2026; before, the OS setting).
const THEME_INIT_SCRIPT = `
(function() {
  var theme = 'dark';
  try {
    if (localStorage.getItem('dispatch_theme') === 'light') theme = 'light';
  } catch (e) {}
  document.documentElement.setAttribute('data-theme', theme);
})();
`;

// No request-time reads here (no session, cookies or headers): anything the
// root layout reads per request makes every page on the site render per
// request, which spent the Hobby plan's 4 hours of Active CPU a month
// (account paused 17 November 2026). Who is signed in is read in the browser
// (components/auth/AuthProvider.tsx).
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&family=IBM+Plex+Mono:wght@300;400;500;600&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <AuthProvider>
          <AuthModalProvider>
            <Masthead />
            <TopNav />
            <main>{children}</main>
            <Footer />
            <AuthModal />
          </AuthModalProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
