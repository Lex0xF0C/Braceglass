# Hand-off from other apps (XMLens)

Braceglass can receive one document from a page of the **same origin** that opens it, such as
XMLens at `https://lex0xf0c.github.io/XMLens/` (plan: M4 "link from XMLens"). The page sends the
text with `postMessage`; nothing goes through the network or the URL, so the document stays in the
browser and large documents work.

## Protocol (version 1)

1. The sender opens Braceglass with the fragment `#receive`, keeping a reference to the window. It
   must not use `noopener`, because Braceglass answers through `window.opener`:

   ```js
   const target = window.open('../Braceglass/#receive', '_blank');
   ```

2. Braceglass removes the fragment and posts `{ type: 'braceglass:ready', version: 1 }` to its
   opener, with the target origin set to its own origin.
3. The sender answers with one message, also with its own origin as the target origin:

   ```js
   window.addEventListener('message', function onReady(event) {
     if (
       event.origin !== location.origin ||
       event.source !== target ||
       event.data?.type !== 'braceglass:ready'
     ) {
       return;
     }
     window.removeEventListener('message', onReady);
     target.postMessage(
       {
         type: 'braceglass:open',
         version: 1,
         name: 'catalog.xml', // file name shown in Braceglass
         mediaType: 'application/xml', // or 'application/json'
         text: xmlText,
         mapping: 'jsonml', // XML only: 'jsonml' (any XML, default) or 'xpath'
       },
       location.origin,
     );
   });
   ```

4. Braceglass accepts the first valid `braceglass:open` message from its opener within 30 seconds.
   JSON opens as the document. XML is converted in the Convert tab with the given mapping
   (`xpath` = XPath Functions 3.1 representation of JSON, `jsonml` = JsonML), and the JSON result
   opens as the document.

## Rules

- Messages from other origins or other windows are ignored. Everything served from
  `https://lex0xf0c.github.io/` shares one origin, so only the maintainer's pages can send.
- `name` is 1–255 characters (path separators become `_`); `text` is at most 128 Mi UTF-16 code
  units; the usual size tiers and the 32 MiB XML limit still apply.
- Development servers on different ports are different origins, so test the hand-off with both
  apps served from one origin.
