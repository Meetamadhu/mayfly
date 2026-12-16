import { LandingFooter, SiteHeader } from "@/components/landing";

/**
 * Mayfly on your phone: the Android download and the iPhone home-screen steps. This used to be a section of the home
 * page; it moved here (linked from the footer) so the home page runs straight from Plans to the FAQ and sign-up.
 */
export function AppDownloadPage() {
  return (
    <main className="lp lp-app-page">
      <SiteHeader offHome sticky />
      <div className="lp-band lp-band-app">
        <section className="lp-section" id="app" aria-labelledby="lp-app-title">
          <p className="lp-kicker">Android and iPhone</p>
          <h1 id="lp-app-title" className="lp-app-h1">Mayfly on your phone.</h1>
          <p className="lp-app-lede">
            For the reviewers, designers, testers and managers who check or approve work on the go: open a preview, see
            which are awake or asleep, and keep one up for a demo. Developers can keep using the website, which does
            everything the app does.
          </p>
          <div className="lp-app">
            <aside className="lp-app-get" aria-labelledby="lp-app-get-title">
              <h3 id="lp-app-get-title">Get the app</h3>
              <p>Opens full screen, like any other app, and keeps itself up to date: every improvement to Mayfly shows up the next time you open it.</p>
              <div className="lp-app-ways">
                <div className="lp-app-way">
                  <h4>Android</h4>
                  <a className="lp-btn lp-btn-lg" href="/downloads/mayfly.apk" download="Mayfly.apk">
                    Download for Android
                  </a>
                  <p className="lp-app-small">APK, about 1 MB. Android asks once to allow installs from your browser.</p>
                </div>
                <div className="lp-app-way lp-app-ios" aria-labelledby="lp-app-ios-title">
                  <h4 id="lp-app-ios-title">iPhone and iPad</h4>
                  <p className="lp-app-small">No download needed. Add Mayfly to your home screen from Safari:</p>
                  <ol>
                    <li>Open this page in <strong>Safari</strong>.</li>
                    <li>
                      Tap <strong>Share</strong>{" "}
                      <svg className="lp-ios-share" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" />
                        <path d="M6 11H5v10h14V11h-1" />
                      </svg>
                    </li>
                    <li>
                      Tap <strong>Add to Home Screen</strong>.
                    </li>
                  </ol>
                </div>
              </div>
            </aside>
          </div>
        </section>
      </div>
      <LandingFooter />
    </main>
  );
}
