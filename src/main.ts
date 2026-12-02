/**
 * The page's entry: the theme first, then the source, then the window — or,
 * on the site with no token kept, the sign-in.
 */

import 'chromokit/tokens.css'
import 'chromokit/components.css'
import './ui/styles.css'

import { App } from './app/App'
import { connect } from './app/connect'
import { signInPage } from './ui/SignIn'
import { initTheme } from './ui/ThemeToggle'
import { startTicker } from './ui/time'
import { mountPinnedNotice } from './ui/VersionPicker'

initTheme()
const engine = connect()
if (engine === null) {
  // The site with no token kept: the sign-in, and nothing else (SPECS §2.3).
  document.getElementById('app')?.replaceWith(signInPage())
} else {
  document.getElementById('app')?.replaceWith(new App(engine).el)
  startTicker(document)
}
mountPinnedNotice()
