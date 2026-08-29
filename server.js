const express = require('express');
const path = require('path');
const app = express();
const port = 3000;

// Serve static files from root directory
app.use(express.static(path.join(__dirname, 'public')));

// Route all requests to index.html for SPA routing
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, () => {
  console.log(`PSX Jailbreak server running at http://localhost:${port}`);
});