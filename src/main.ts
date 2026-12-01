/**
 * The page's entry: the theme first, then the source, then the window.
 */

import 'chromokit/tokens.css'
import 'chromokit/components.css'
import './ui/styles.css'

import { App } from './app/App'
import { connect } from './app/connect'
import { initTheme } from './ui/ThemeToggle'
import { startTicker } from './ui/time'
import { mountPinnedNotice } from './ui/VersionPicker'

initTheme()
const engine = connect()
const app = new App(engine)
document.getElementById('app')?.replaceWith(app.el)
startTicker(document)
mountPinnedNotice()
