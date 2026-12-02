// What the house model (Claude Sonnet 5.5, text only) saved as a plain chat's whole answer on Dec 2: its web_fetch call
// as a tag in Anthropic's own namespace, left open, after one search. Nothing ran and the tag was the reply. The
// namespace is written in parts so a tool that strips it from text it shows can't change the fixture.
export const LEAKED_FETCH = '<' + 'ant' + 'ml:web_fetch>https://www.warcrafttavern.com/forever/guides/pvp-vendors/';
