import { browserSuite } from './suite.mjs';
import { reading } from './public/reading.mjs';
import { responses } from './public/responses.mjs';
import { collections } from './public/collections.mjs';
import { browse } from './public/browse.mjs';
import { navigation } from './public/navigation.mjs';
import { dialogs } from './public/dialogs.mjs';

browserSuite('public pages', {
  ...reading,
  ...responses,
  ...collections,
  ...browse,
  ...navigation,
  ...dialogs,
});
