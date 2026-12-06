// Pages Function: hands the request to server/ (see server/market.ts).
import { type PagesContext, pagesHandle } from "../../../server/pages";

export const onRequest = (ctx: PagesContext): Promise<Response> => pagesHandle("market", ctx);
