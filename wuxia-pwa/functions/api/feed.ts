// Pages Function: hands the request to server/ (see server/feed.ts).
import { type PagesContext, pagesHandle } from "../../server/pages";

export const onRequest = (ctx: PagesContext): Promise<Response> => pagesHandle("feed", ctx);
