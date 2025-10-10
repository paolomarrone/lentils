// This file contains the financial data for the chart.

const chartData = {
  initialNetWorth: 10000,
  financialEvents: []
};

// --- Data Generation for 12 Months ---

const generateData = () => {
  let events = [];
  const months = 6;

  for (let month = 0; month < months; month++) {
    const baseDay = month * 30; // Approximate start day of the month

    // --- Recurring Monthly Events ---
    // Income
    events.push({ day: baseDay + 1, type: 'income', amount: 4200, label: 'Salary' });
    
    // Major Expenses
    events.push({ day: baseDay + 2, type: 'expense', amount: 1600, label: 'Rent/Mortgage' });
    events.push({ day: baseDay + 15, type: 'expense', amount: 350, label: 'Car Payment' });
    events.push({ day: baseDay + 20, type: 'expense', amount: parseFloat((180 + Math.random() * 60).toFixed(2)), label: 'Utilities' });
    events.push({ day: baseDay + 10, type: 'expense', amount: 65, label: 'Subscriptions' });
    
    // --- Recurring Weekly Events ---
    for (let week = 0; week < 4; week++) {
        events.push({ day: baseDay + (week * 7) + 4, type: 'expense', amount: parseFloat((120 + Math.random() * 80).toFixed(2)), label: 'Groceries' });
    }

    // --- Irregular / Random Events ---
    // Dining Out (1-3 times a month)
    for (let i = 0; i < Math.ceil(Math.random() * 3); i++) {
        events.push({ day: baseDay + Math.floor(Math.random() * 28) + 1, type: 'expense', amount: parseFloat((40 + Math.random() * 100).toFixed(2)), label: 'Dining Out' });
    }

    // Shopping (0-2 times a month)
    for (let i = 0; i < Math.floor(Math.random() * 3); i++) {
        events.push({ day: baseDay + Math.floor(Math.random() * 28) + 1, type: 'expense', amount: parseFloat((50 + Math.random() * 250).toFixed(2)), label: 'Shopping' });
    }
    
    // Freelance Income (35% chance each month)
    if (Math.random() > 0.65) {
        events.push({ day: baseDay + Math.floor(Math.random() * 20) + 5, type: 'income', amount: parseFloat((250 + Math.random() * 750).toFixed(2)), label: 'Freelance' });
    }

    // Semi-annual Bonus (in month 5 and 11)
    if (month === 5 || month === 11) {
        events.push({ day: baseDay + 15, type: 'income', amount: 2000, label: 'Bonus' });
    }

    // Annual Insurance Payment (in month 2)
    if (month === 2) {
        events.push({ day: baseDay + 25, type: 'expense', amount: 800, label: 'Annual Insurance' });
    }
  }
  
  return events;
};

chartData.financialEvents = generateData();