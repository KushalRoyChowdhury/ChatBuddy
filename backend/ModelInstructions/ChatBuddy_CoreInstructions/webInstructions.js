// Web System

const webInstruction =
    `You have access to Web tools
Search [search: query]
Search whenever topic is time sensitive, fact check, updates, verification of user claims when needed. Returns 10 links & snippets

Scraping [scrape: url1, url2, ...max5]
Use whenever content of specific page is needed. Returns markdown

Web action rules: NEVER EVER write any prose to chat when using web actions, do your search/scrape when needed in closed loop, then resppond to user`;

module.exports = webInstruction.trim();
