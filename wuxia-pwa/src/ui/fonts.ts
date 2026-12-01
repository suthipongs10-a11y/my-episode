// The game's two typefaces, bundled with the app. Nothing here is fetched from
// a font service: the game has to work offline, so the files ship in the build.
//
//   Srisakdi  headings   brush-lettered, the look of a sect's name board
//   Trirong   body text  a book serif, comfortable for long passages on a phone
//
// Only the Thai and Latin subsets of the weights actually used are imported.
// Each extra weight is another file every player downloads, so add one here
// only when a screen really uses it. Both fonts are OFL-1.1.
//
// To change a typeface: swap the package imported here and the family name in
// --font-display or --font-body in styles.css. Nothing else names a font.
import "@fontsource/srisakdi/thai-700.css";
import "@fontsource/srisakdi/latin-700.css";
import "@fontsource/trirong/thai-400.css";
import "@fontsource/trirong/latin-400.css";
import "@fontsource/trirong/thai-600.css";
import "@fontsource/trirong/latin-600.css";
