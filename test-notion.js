const axios = require('axios');

async function search(token) {
  try {
    const response = await axios({
      method: 'POST',
      url: 'https://api.notion.com/v1/search',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json'
      },
      data: {
        filter: {
          value: 'database',
          property: 'object'
        }
      }
    });
    
    console.log(JSON.stringify(response.data.results.map(db => ({ id: db.id, title: db.title?.[0]?.plain_text })), null, 2));
  } catch (e) {
    console.error(e.response?.data || e.message);
    process.exitCode = 1;
  }
}

const token = process.env.NOTION_TOKEN;
if (!token) {
  console.error('Set the NOTION_TOKEN environment variable before running this script.');
  process.exitCode = 1;
} else {
  search(token);
}