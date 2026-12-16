/* Every stylesheet the app loads, in cascade order — one list, imported by
   main.tsx and by the dev stages (src/dev/nono-stage.tsx). A sheet added here
   reaches both, so an audit cannot end up measuring a cascade the app does not
   have. Never import a sheet from src/styles/ anywhere else: audit-ui fails on
   a hand-written copy, because that is exactly how the two lists drifted apart
   before.

   Order matters, and the comments say why:
   - the shared Nostroma layer's tokens and components first, then the app's own rules;
   - the Nostroma base, which owns the palette and geometry over that layer;
   - workbench last of the layout rules, the assistant after it. */

import './nostroma/tokens.css';
import './nostroma/components.css';
import './app.css';

import './annotation-fixes.css';

// Settings → App guide: its own words, and the one place they are laid out.
import './guide.css';

// The first-run tour: Nono on the left, the area being explained on the right.
import './app-tour.css';

// The second line of a menu item: what the option does, under its label.
import './hints.css';
import './monitor.css';
import './time-skip.css';

import './model-run.css';

import './onboarding.css';

import './board.css';

import './gpu-roles.css';

import './engine-tab.css';

// Loaded last: the shared depth, material and interaction treatment. See the
// header of that file for the order of the layers and why it sits here.
import './liquid.css';

// Nostroma's base: amber-phosphor palette, faces and square corners. It loads
// after the shared layer and liquid.css so it is the last word on those.
import './nostroma-crt.css';

// The right-side local tools dock, last so its layout rules see every screen.
import './workbench.css';
import './nono.css';
import './start.css';

// The readings beside the composer, and the start's own window, over the shell.
import './vitals.css';
import './boot.css';

// The app's shell, over the sheets above: the top line, the dock and the box.
import './instrument-shell.css';
