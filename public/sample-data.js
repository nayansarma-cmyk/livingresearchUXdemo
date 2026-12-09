/* SAMPLE DATA for the UX demo. All clients and figures are fictional.
 * Dates are generated relative to today so the data always looks freshly updated.
 * To connect real sources later, replace this file with a call to a backend that returns the same shape. */
window.SAMPLE = (() => {
  const DAY = 86400000, now = Date.now();
  const iso = n => new Date(now - n * DAY).toISOString().slice(0, 10);
  const month = n => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - n); return d.toISOString().slice(0, 7); };
  const quarter = n => { const d = new Date(); d.setMonth(d.getMonth() - 3 * n); return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`; };
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = (r, a) => a[Math.floor(r() * a.length)];
  const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));
  const gen = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

  /* --- Alder & Finch Retail --- */
  let r = rng(11);
  const price = { Footwear: 62, Apparel: 38, Accessories: 21, Home: 74 };
  const orders = gen(30, i => { const cat = pick(r, Object.keys(price)), u = int(r, 1, 14);
    return [`ORD-${4100 + i}`, iso(Math.floor(i / 2)), pick(r, ['North', 'South', 'East', 'West', 'Online']), cat, u, u * price[cat]]; });
  const stock = gen(12, i => [`SKU-${200 + i}`, pick(r, Object.keys(price)), pick(r, ['Leeds', 'Reading', 'Glasgow']), int(r, 0, 400), 60]);
  const members = gen(20, i => [`M-${1000 + i}`, pick(r, ['Bronze', 'Silver', 'Gold', 'Platinum']), pick(r, ['North', 'South', 'East', 'West']), iso(int(r, 30, 900)), iso(int(r, 0, 120)), int(r, 120, 4200)]);

  /* --- Meridian Health Group (aggregated operational metrics only, no patient data) --- */
  r = rng(23);
  const facilities = ['Riverside Clinic', 'Eastgate Hospital', 'Oakfield Centre', 'St Anne Outpatient', 'Westbrook Clinic'];
  const facMetrics = facilities.flatMap(f => [2, 1, 0].map(m => [f, month(m), int(r, 900, 3200), +(r() * 10 + 3).toFixed(1), int(r, 12, 55)]));
  const staffing = facilities.flatMap(f => ['Nurse', 'Administrator'].map(role => { const b = int(r, 10, 40); return [f, role, b - int(r, 0, 6), b]; }));

  /* --- Cobalt Logistics --- */
  r = rng(37);
  const cities = ['Rotterdam', 'Hamburg', 'Lyon', 'Milan', 'Madrid', 'Warsaw'];
  const shipments = gen(28, i => { const st = pick(r, ['Delivered', 'Delivered', 'In transit', 'Delayed']);
    return [`SHP-${8800 + i}`, iso(Math.floor(i / 2)), pick(r, cities), pick(r, cities), pick(r, ['FastFreight', 'EuroHaul', 'BlueLine']), st, st === 'Delayed' ? int(r, 4, 48) : 0, int(r, 400, 3800)]; });
  const fleet = gen(10, i => [`TRK-${String(i + 1).padStart(2, '0')}`, pick(r, ['Rigid', 'Articulated', 'Van']), iso(int(r, 5, 200)), int(r, 20000, 480000), pick(r, ['Active', 'Active', 'Active', 'In service', 'Service due'])]);

  /* --- Harbor Point Bank (aggregated, synthetic) --- */
  r = rng(53);
  const branches = ['City Centre', 'Docklands', 'Northgate', 'Riverside', 'Southfield', 'Airport'];
  const branchPerf = branches.flatMap(b => [1, 0].map(q => [b, quarter(q), int(r, 180, 900), +(r() * 40 + 8).toFixed(1), int(r, 2, 30)]));
  const digital = gen(6, i => [month(5 - i), int(r, 410, 520) + i * 8, +(r() * 4 + 6).toFixed(1), +(r() * 2 + 1).toFixed(2), int(r, 900, 2400)]);

  const T = (name, columns, rows) => ({ name, columns, rows });
  const clients = [
    { id: 'disney-api', name: 'Disney API (public dataset)', industry: 'Media & Entertainment', lastActive: 'live data source', live: true },
    { id: 'alder', name: 'Alder & Finch Retail', industry: 'Retail', lastActive: '2 days ago' },
    { id: 'meridian', name: 'Meridian Health Group', industry: 'Healthcare', lastActive: '4 days ago' },
    { id: 'cobalt', name: 'Cobalt Logistics', industry: 'Transport & Logistics', lastActive: '1 week ago' },
    { id: 'harbor', name: 'Harbor Point Bank', industry: 'Financial Services', lastActive: '2 weeks ago' },
  ];
  const databases = [
    { id: 'disney-characters', clientId: 'disney-api', name: 'Disney Characters', engine: 'REST API (live)', refreshed: iso(0), live: { base: 'https://api.disneyapi.dev/character' },
      description: 'Live database of Disney characters with their films, TV shows, video games, park attractions, allies and enemies. Indexed from api.disneyapi.dev and searched with embeddings (retrieval-augmented generation).',
      tables: [],
      starters: [{ title: 'Frozen characters', prompt: 'Which characters appear in Frozen, and what other films or shows are they in?' }, { title: 'Gravity Falls', prompt: 'List characters from the TV show Gravity Falls and name their allies.' }, { title: 'Mickey Mouse', prompt: 'Tell me about Mickey Mouse: films, TV shows, video games and allies.' }, { title: 'Database size', prompt: 'How many characters are in this database, and which fields does each record have?' }] },
    { id: 'alder-sales', clientId: 'alder', name: 'Sales & Inventory', engine: 'PostgreSQL', refreshed: iso(0),
      description: 'Order history and warehouse stock levels by region and category.',
      tables: [T('orders', ['order_id', 'order_date', 'region', 'category', 'units', 'revenue_gbp'], orders), T('stock_levels', ['sku', 'category', 'warehouse', 'on_hand', 'reorder_point'], stock)],
      starters: [{ title: 'Top region', prompt: 'Which region generated the most revenue, and how does it compare with the others?' }, { title: 'Reorder risk', prompt: 'Which SKUs are below their reorder point? Group them by warehouse.' }, { title: 'Category mix', prompt: 'Show total units and revenue by category as a table.' }, { title: 'Recent trend', prompt: 'How did revenue in the last 7 days compare with the 7 days before that?' }] },
    { id: 'alder-loyalty', clientId: 'alder', name: 'Customer Loyalty', engine: 'Snowflake', refreshed: iso(1),
      description: 'Loyalty members by tier with purchase recency and lifetime value.',
      tables: [T('members', ['member_id', 'tier', 'region', 'joined', 'last_purchase', 'lifetime_value_gbp'], members)],
      starters: [{ title: 'Tier value', prompt: 'What is the average lifetime value per loyalty tier?' }, { title: 'Lapsing members', prompt: 'List members who have not purchased in over 90 days, highest lifetime value first.' }, { title: 'Regional split', prompt: 'How many members are in each region and tier?' }, { title: 'Top members', prompt: 'Who are the five highest-value members and where are they based?' }] },
    { id: 'meridian-ops', clientId: 'meridian', name: 'Facility Operations', engine: 'Azure SQL', refreshed: iso(0),
      description: 'Monthly appointments, no-show rates, waiting times and staffing by facility. Aggregated, no patient data.',
      tables: [T('facility_metrics', ['facility', 'month', 'appointments', 'no_show_pct', 'avg_wait_min'], facMetrics), T('staffing', ['facility', 'role', 'fte_filled', 'fte_budget'], staffing)],
      starters: [{ title: 'Longest waits', prompt: 'Which facility has the longest average wait this month, and is it getting better or worse?' }, { title: 'No-show hotspots', prompt: 'Rank facilities by no-show rate for the latest month.' }, { title: 'Staffing gaps', prompt: 'Where is filled FTE furthest below budget? Show the gap per facility and role.' }, { title: 'Volume trend', prompt: 'Show appointments by facility across the three months as a table.' }] },
    { id: 'cobalt-ship', clientId: 'cobalt', name: 'Shipments', engine: 'SQL Server', refreshed: iso(0),
      description: 'Shipment status, carriers, delays and cost across European lanes.',
      tables: [T('shipments', ['shipment_id', 'ship_date', 'origin', 'destination', 'carrier', 'status', 'delay_hours', 'cost_eur'], shipments)],
      starters: [{ title: 'Delay by carrier', prompt: 'Which carrier has the most delayed shipments and the highest average delay?' }, { title: 'Costly lanes', prompt: 'What are the five most expensive origin-destination lanes by average cost?' }, { title: 'On-time rate', prompt: 'What percentage of shipments are delayed, and how does that vary by carrier?' }, { title: 'In transit', prompt: 'List all shipments currently in transit.' }] },
    { id: 'cobalt-fleet', clientId: 'cobalt', name: 'Fleet Maintenance', engine: 'SQL Server', refreshed: iso(2),
      description: 'Vehicle type, mileage, last service date and service status.',
      tables: [T('vehicles', ['vehicle_id', 'type', 'last_service', 'odometer_km', 'status'], fleet)],
      starters: [{ title: 'Service due', prompt: 'Which vehicles are due for service or currently in service?' }, { title: 'High mileage', prompt: 'List the three vehicles with the highest mileage.' }, { title: 'Long since service', prompt: 'Which vehicles have gone longest without a service?' }, { title: 'Fleet summary', prompt: 'Summarise the fleet by type and status.' }] },
    { id: 'harbor-branch', clientId: 'harbor', name: 'Branch Performance', engine: 'Oracle', refreshed: iso(1),
      description: 'Quarterly new accounts, loan volume and complaints by branch. Aggregated, synthetic.',
      tables: [T('branch_performance', ['branch', 'quarter', 'new_accounts', 'loan_volume_m', 'complaints'], branchPerf)],
      starters: [{ title: 'Best branch', prompt: 'Which branch opened the most new accounts in the latest quarter?' }, { title: 'Quarter on quarter', prompt: 'Compare loan volume between the two quarters for each branch.' }, { title: 'Complaints', prompt: 'Which branches saw complaints increase quarter on quarter?' }, { title: 'Totals', prompt: 'Give totals for new accounts, loan volume and complaints per quarter.' }] },
    { id: 'harbor-digital', clientId: 'harbor', name: 'Digital Banking Usage', engine: 'BigQuery', refreshed: iso(0),
      description: 'Monthly active users, logins, failed-login rate and support tickets for the mobile app.',
      tables: [T('app_metrics', ['month', 'active_users_k', 'logins_m', 'failed_login_pct', 'support_tickets'], digital)],
      starters: [{ title: 'User growth', prompt: 'How have monthly active users changed over the period?' }, { title: 'Login issues', prompt: 'Is the failed-login rate trending up or down? Which month was worst?' }, { title: 'Support load', prompt: 'Which month had the most support tickets, and how does it relate to active users?' }, { title: 'Summary', prompt: 'Summarise the last six months of app usage in three bullet points.' }] },
  ];
  return { clients, databases };
})();
