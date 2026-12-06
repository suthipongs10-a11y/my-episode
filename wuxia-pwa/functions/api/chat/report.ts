// Pages Function: hands the request to server/ (see server/chat.ts).
import { type PagesContext, pagesHandle } from "../../../server/pages";

export const onRequest = (ctx: PagesContext): Promise<Response> => pagesHandle("chat_report", ctx);
