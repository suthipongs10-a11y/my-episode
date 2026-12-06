// Pages Function: hands the request to server/ (see server/quest.ts).
import { type PagesContext, pagesHandle } from "../../../server/pages";

export const onRequest = (ctx: PagesContext): Promise<Response> => pagesHandle("quest", ctx);
