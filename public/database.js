/* The one database this app queries: a live REST API of Disney characters.
 * The app indexes every record locally (embeddings + keywords) and answers questions from it. */
window.DATABASE = {
  id: 'disney-characters',
  name: 'Disney Characters',
  engine: 'REST API (live)',
  live: { base: 'https://api.disneyapi.dev/character' },
  tagline: 'Ask any questions about Disney characters!',
  description: 'Every character with their films, TV shows, video games, park attractions, allies and enemies.',
  starters: [
    { title: 'Frozen characters', prompt: 'Which characters appear in Frozen, and what other films or shows are they in?' },
    { title: 'Gravity Falls', prompt: 'List characters from the TV show Gravity Falls and name their allies.' },
    { title: 'Mickey Mouse', prompt: 'Tell me about Mickey Mouse: films, TV shows, video games and allies.' },
    { title: 'Database size', prompt: 'How many characters are in this database, and which fields does each record have?' },
  ],
};
