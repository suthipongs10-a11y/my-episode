// Pages Function: hands the request to server/ (see server/api.ts).
import { type PagesContext, pagesHandle } from "../../../server/pages";

export const onRequest = (ctx: PagesContext): Promise<Response> => pagesHandle("run_new", ctx);
