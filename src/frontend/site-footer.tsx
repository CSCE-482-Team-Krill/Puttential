import { CREDIT, SITE_SUMMARY } from './site-info';

/** Tells visitors what the game is and links the privacy policy (Google requires both). */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <p>
        {SITE_SUMMARY} {CREDIT} · <a href="/privacy">Privacy</a>
      </p>
    </footer>
  );
}
