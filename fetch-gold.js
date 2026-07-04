const fs = require('fs');

async function fetchGold() {
  console.log("Fetching Gold data from Yahoo Finance...");
  try {
    // GC=F is the ticker for Gold Futures
    const response = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=1d&range=5y', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    const result = data.chart.result[0];
    const timestamps = result.timestamp;
    const quote = result.indicators.quote[0];

    // Create CSV content
    let csvContent = 'Date,Open,High,Low,Close,Volume\n';
    
    for (let i = 0; i < timestamps.length; i++) {
      // Skip null values
      if (quote.close[i] === null) continue;

      const date = new Date(timestamps[i] * 1000).toISOString();
      const open = quote.open[i];
      const high = quote.high[i];
      const low = quote.low[i];
      const close = quote.close[i];
      const volume = quote.volume[i] || 0;

      csvContent += `${date},${open},${high},${low},${close},${volume}\n`;
    }

    fs.writeFileSync('gold_data.csv', csvContent);
    console.log("Successfully saved 5 years of Gold data to gold_data.csv in your project folder!");
    
  } catch (error) {
    console.error("Failed to fetch data:", error);
  }
}

fetchGold();
