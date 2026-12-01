import { CREDIT, SITE_SUMMARY } from './site-info';

/**
 * Tells visitors what the game is and links the privacy policy (Google
 * requires both on the home page). Pages that scroll show it at the bottom.
 */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <p>
        {SITE_SUMMARY} {CREDIT} · <a href="/privacy">Privacy</a>
      </p>
    </footer>
  );
}

/**
 * The same sentence and link inside the header, for the landscape layout,
 * where the course fills the viewport and the page never scrolls. It shrinks
 * with an ellipsis, so the header keeps its height.
 */
export function SiteTagline() {
  return (
    <p className="site-tagline">
      <span className="site-tagline-text">{SITE_SUMMARY}</span>
      <a href="/privacy">Privacy</a>
    </p>
  );
}
