import type { Metadata } from 'next';
import { BrandLogo } from '../../brand-logo';
import { SiteFooter } from '../../site-footer';
import {
  CONTACT_EMAIL,
  OPERATOR,
  OPERATOR_DETAIL,
  PRIVACY_UPDATED,
  SITE_SUMMARY,
} from '../../site-info';

export const metadata: Metadata = {
  title: 'Privacy | Puttential',
  description: 'What Puttential stores, why, who processes it, and how to have it removed.',
};

const mail = `mailto:${CONTACT_EMAIL}`;

export default function PrivacyPage() {
  return (
    <div className="site-wrap">
      <header className="site-header">
        <a className="brand" href="/" aria-label="Puttential home">
          <BrandLogo />
        </a>
      </header>
      <main className="dashboard legal-page" aria-labelledby="privacy-title">
        <article>
          <p className="section-kicker">PUTTENTIAL</p>
          <h1 id="privacy-title">Privacy policy</h1>
          <p className="legal-updated">Last updated {PRIVACY_UPDATED}</p>
          <p>
            {SITE_SUMMARY} Players compare solutions on daily leaderboards and share their own
            courses. It is run by {OPERATOR}, {OPERATOR_DETAIL}. This page explains what the game
            stores about you, why, who helps us run it, and how to have your data removed. Questions
            go to <a href={mail}>{CONTACT_EMAIL}</a>.
          </p>

          <h2>Playing as a guest</h2>
          <p>You can play without an account. To keep your results, we store:</p>
          <ul>
            <li>
              A random guest token in a cookie named <code>puttential_guest</code> (HttpOnly, one
              year). Our database keeps only a hash of it.
            </li>
            <li>
              Your nickname. New guests get a generated name such as <q>Player 3fa9c2</q> until they
              choose one.
            </li>
            <li>
              Your runs: the tiles you placed, when each run started and finished, the result the
              server verified, and the data needed to replay it.
            </li>
            <li>Your progress on each course, including attempt counts and best results.</li>
            <li>Courses you publish to Community, with your nickname as the author.</li>
          </ul>

          <h2>Accounts</h2>
          <p>An account is optional. If you create one, we also store:</p>
          <ul>
            <li>Your email address, username, and whether you have confirmed the email.</li>
            <li>
              Your password, only as a salted hash. We never see or store the password itself.
            </li>
            <li>
              Sign-in sessions: a session cookie (<code>puttential.session_token</code>, up to 30
              days) and, for each session, the IP address and browser description it was created
              from.
            </li>
            <li>A link between the account and its guest progress, so results follow you.</li>
          </ul>
          <p>
            We send account email (confirmation and password reset links) only when you ask for it.
            We do not send newsletters or marketing.
          </p>

          <h2>Signing in with Google</h2>
          <p>
            If you choose Google, Google shares your basic profile with us: your Google account ID,
            name, email address, whether Google has verified that address, and the address of your
            profile picture. We request no other Google data.
          </p>
          <ul>
            <li>
              <strong>Use.</strong> Only to create your Puttential account, sign you in, and show
              your email address on your own Profile.
            </li>
            <li>
              <strong>Storage.</strong> In our database, together with the rest of your account.
              Your profile picture address is stored but not shown to anyone. The sign-in tokens
              Google issues are kept with the link to your Google account; we do not use them to
              call Google.
            </li>
            <li>
              <strong>Sharing.</strong> We do not sell, share, or transfer Google user data, use it
              for advertising, or use it to train AI or machine learning models.
            </li>
            <li>
              <strong>Removal.</strong> Deleting your account removes the Google link (see below).
              You can also remove Puttential at{' '}
              <a href="https://myaccount.google.com/connections">
                myaccount.google.com/connections
              </a>
              .
            </li>
          </ul>

          <h2>What other players see</h2>
          <p>
            Your nickname, your scores, and your position on leaderboards are public. Other players
            can watch replays of leaderboard runs; for a daily course, only after that day&rsquo;s
            course ends. Courses you publish show your nickname. Your email address, username, and
            sign-in details are never shown to other players.
          </p>

          <h2>Stored only in your browser</h2>
          <p>
            Settings such as sound and reduced motion, whether you have seen the tutorials, a local
            copy of course progress, and unsaved editor drafts stay in your browser&rsquo;s storage.
            We do not collect them. Clearing site data removes them.
          </p>

          <h2>Abuse protection</h2>
          <p>
            To limit spam and repeated sign-in attempts we count requests per network address and
            emails per recipient. These counters store hashed values, not the addresses themselves,
            and are deleted within a few days.
          </p>

          <h2>Services that process data for us</h2>
          <ul>
            <li>
              <strong>Vercel</strong> hosts the website and keeps standard request logs.
            </li>
            <li>
              <strong>Neon</strong> hosts our PostgreSQL database.
            </li>
            <li>
              <strong>Resend</strong> delivers account email.
            </li>
            <li>
              <strong>Google</strong> handles Google sign-in, if you use it.
            </li>
          </ul>
          <p>
            We do not use advertising, analytics, or tracking scripts, and we do not sell personal
            data.
          </p>

          <h2>How long we keep data</h2>
          <ul>
            <li>Sign-in sessions end after 30 days, or earlier when you log out.</li>
            <li>Email links expire: confirmation after 24 hours, password reset after one hour.</li>
            <li>
              Game results, leaderboards, and accounts are kept while the project runs, so
              leaderboards stay complete.
            </li>
          </ul>

          <h2>Deleting your data</h2>
          <p>
            To delete your account, open <strong>Profile</strong> and choose{' '}
            <strong>Delete account</strong>. This removes its email address, password, Google link,
            and sessions right away. Your past results stay on leaderboards under your nickname,
            marked &ldquo;(account deleted)&rdquo;, and courses you published stay available. The
            device you used continues as a new guest.
          </p>
          <p>
            To have guest results or anything else removed, email <a href={mail}>{CONTACT_EMAIL}</a>{' '}
            with your nickname, or from the address on your account.
          </p>

          <h2>Children</h2>
          <p>
            Puttential is not directed at children under 13, and we do not knowingly collect
            personal information from them. If you believe a child has created an account, contact
            us and we will delete it.
          </p>

          <h2>Changes</h2>
          <p>
            If this policy changes, we will update this page and the date at the top before the
            change takes effect.
          </p>
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
