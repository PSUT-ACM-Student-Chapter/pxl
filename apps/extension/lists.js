const applySolved = (hide) => document.documentElement.classList.toggle("pxl-hide-solved", hide);
chrome.storage.sync.get({ hideSolved: false }).then(({ hideSolved }) => applySolved(hideSolved));
chrome.storage.onChanged.addListener(({ hideSolved }) => hideSolved && applySolved(hideSolved.newValue));
