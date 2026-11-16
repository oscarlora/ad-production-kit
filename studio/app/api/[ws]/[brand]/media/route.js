import { brandRoute, jsonRes } from '../../../../../lib/server/http.js';
import { mediaRecords, swipedBy } from '../../../../../lib/server/media.js';
import { sharedLibraryDir } from '../../../../../lib/server/root.js';

// ?shared: the shared library's records instead (music, sound effects).
export const GET = brandRoute(async (req, ctx) => (new URL(req.url).searchParams.has('shared')
  ? jsonRes({ records: await mediaRecords(sharedLibraryDir()) })
  : jsonRes({ records: await mediaRecords(ctx.dir), swipedBy: await swipedBy(ctx.dir) })));
