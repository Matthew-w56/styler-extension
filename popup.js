// Configuration - Easy to modify for fine-tuning
const CONFIG = {
    // API Settings
    GEMINI_MODEL: 'gemini-1.5-flash',
    API_TIMEOUT: 30000, // 30 seconds
    MAX_RETRIES: 2,
    
    // Content Limits
    MAX_HTML_LENGTH: 50000,
    MAX_CSS_LENGTH: 5000,
    MAX_DOM_DEPTH: 10,
    
    // UI Settings
    MAX_TEXTAREA_HEIGHT: 80,
    ERROR_DISPLAY_DURATION: 3000,
    SUCCESS_INDICATOR_DURATION: 3000,
    
    // Generation Parameters
    TEMPERATURE: 0.7,
    TOP_K: 40,
    TOP_P: 0.95,
    MAX_OUTPUT_TOKENS: 1024,
    
    // Validation
    API_KEY_PREFIX: 'AIza',
    MIN_MESSAGE_LENGTH: 1
};

class StyleAssistant {
    constructor() {
        this.apiKey = null;
        this.conversationHistory = []; // Track conversation for API
        this.isLoading = false;
        this.currentPageData = null;
        this.isInFollowUpMode = false;

        this.initializeElements();
        this.bindEvents();
        this.checkApiKey();
    }

    initializeElements() {
        // Screens
        this.apiKeyScreen = document.getElementById('api-key-screen');
        this.chatScreen = document.getElementById('chat-screen');
        this.settingsOverlay = document.getElementById('settings-overlay');

        // API Key elements
        this.apiKeyInput = document.getElementById('api-key-input');
        this.saveKeyBtn = document.getElementById('save-key-btn');

        // Chat elements
        this.chatMessages = document.getElementById('chat-messages');
        this.chatInput = document.getElementById('chat-input');
        this.sendBtn = document.getElementById('send-btn');

        // Settings elements
        this.settingsBtn = document.getElementById('settings-btn');
        this.changeKeyBtn = document.getElementById('change-key-btn');
        this.closeSettingsBtn = document.getElementById('close-settings-btn');
    }

    bindEvents() {
        // API Key events
        this.saveKeyBtn.addEventListener('click', () => this.saveApiKey());
        this.apiKeyInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.saveApiKey();
        });
        this.apiKeyInput.addEventListener('input', () => this.validateApiKeyInput());

        // Chat events
        this.sendBtn.addEventListener('click', () => this.sendMessage());
        this.chatInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.sendMessage();
            }
        });
        this.chatInput.addEventListener('input', () => this.adjustTextareaHeight());

        // Settings events
        this.settingsBtn.addEventListener('click', () => this.showSettings());
        this.changeKeyBtn.addEventListener('click', () => this.changeApiKey());
        this.closeSettingsBtn.addEventListener('click', () => this.hideSettings());
        this.settingsOverlay.addEventListener('click', (e) => {
            if (e.target === this.settingsOverlay) this.hideSettings();
        });
    }

    async checkApiKey() {
        try {
            const result = await chrome.storage.local.get(['geminiApiKey']);
            if (result.geminiApiKey) {
                this.apiKey = result.geminiApiKey;
                this.showChatScreen();
            } else {
                this.showApiKeyScreen();
            }
        } catch (error) {
            console.error('Error checking API key:', error);
            this.showApiKeyScreen();
        }
    }

    validateApiKeyInput() {
        const value = this.apiKeyInput.value.trim();
        this.saveKeyBtn.disabled = value.length === 0;
    }

    async saveApiKey() {
        const apiKey = this.apiKeyInput.value.trim();
        
        if (!apiKey) {
            this.showError('Please enter a valid API key');
            return;
        }

        // Basic validation - Gemini API keys typically start with 'AIza'
        if (!apiKey.startsWith(CONFIG.API_KEY_PREFIX)) {
            this.showError('Please enter a valid Gemini API key');
            return;
        }

        this.saveKeyBtn.disabled = true;
        this.saveKeyBtn.textContent = 'Saving...';

        try {
            await chrome.storage.local.set({ geminiApiKey: apiKey });
            this.apiKey = apiKey;
            this.showChatScreen();
        } catch (error) {
            console.error('Error saving API key:', error);
            this.showError('Failed to save API key. Please try again.');
        } finally {
            this.saveKeyBtn.disabled = false;
            this.saveKeyBtn.textContent = 'Save Key';
        }
    }

    showError(message) {
        // Create a simple error display
        const existingError = document.querySelector('.error-message');
        if (existingError) {
            existingError.remove();
        }

        const errorDiv = document.createElement('div');
        errorDiv.className = 'error-message';
        errorDiv.style.cssText = `
            color: #d93025;
            font-size: 12px;
            margin-top: 8px;
            text-align: center;
        `;
        errorDiv.textContent = message;

        this.apiKeyInput.parentNode.appendChild(errorDiv);
        
        setTimeout(() => errorDiv.remove(), CONFIG.ERROR_DISPLAY_DURATION);
    }

    showApiKeyScreen() {
        this.apiKeyScreen.classList.remove('hidden');
        this.chatScreen.classList.add('hidden');
        this.apiKeyInput.focus();
    }

    showChatScreen() {
        this.apiKeyScreen.classList.add('hidden');
        this.chatScreen.classList.remove('hidden');
        this.chatInput.focus();
    }

    showSettings() {
        this.settingsOverlay.classList.remove('hidden');
    }

    hideSettings() {
        this.settingsOverlay.classList.add('hidden');
    }

    async changeApiKey() {
        try {
            await chrome.storage.local.remove(['geminiApiKey']);
            this.apiKey = null;
            this.hideSettings();
            this.showApiKeyScreen();
            this.apiKeyInput.value = '';
        } catch (error) {
            console.error('Error removing API key:', error);
        }
    }

    adjustTextareaHeight() {
        this.chatInput.style.height = 'auto';
        this.chatInput.style.height = Math.min(this.chatInput.scrollHeight, CONFIG.MAX_TEXTAREA_HEIGHT) + 'px';
    }

    /**
     * Handles sending user messages and processing AI responses
     * Manages the full flow: validation -> page analysis -> API call -> response processing
     */
    async sendMessage() {
        const message = this.chatInput.value.trim();
        
        if (!message || this.isLoading) return;
        
        // Basic input validation
        if (message.length < CONFIG.MIN_MESSAGE_LENGTH) return;
        if (message.length > 1000) {
            this.addMessage('Message too long. Please keep it under 1000 characters.', 'ai');
            return;
        }

        this.addMessage(message, 'user');
        this.chatInput.value = '';
        this.adjustTextareaHeight();
        
        this.isLoading = true;
        this.sendBtn.disabled = true;
        this.chatInput.disabled = true;

        try {
            // If this is not a follow-up question, capture page data
            if (!this.isInFollowUpMode) {
                this.addMessage('🔍 Analyzing page...', 'ai');
                await this.capturePageData();
            }

            const response = await this.callGeminiAPI(message);
            console.log('🤖 Raw Gemini response:', response);

            const parsedResponse = this.parseGeminiResponse(response);
            console.log('📝 Parsed response:', parsedResponse);

            // Remove the "Analyzing page..." message
            const messages = this.chatMessages.querySelectorAll('.ai-message');
            const lastMessage = messages[messages.length - 1];
            if (lastMessage && lastMessage.querySelector('.message-content')?.textContent.includes('🔍 Analyzing page...')) {
                lastMessage.remove();
            }

            if (parsedResponse.type === 'question') {
                this.addMessage(parsedResponse.content, 'ai');
                this.isInFollowUpMode = true; // Next message will be a follow-up
            } else if (parsedResponse.type === 'query') {
                this.addMessage(`🔍 Searching for elements containing "${parsedResponse.searchText}"...`, 'ai');
                await this.performDOMQuery(parsedResponse.searchText);
                this.isInFollowUpMode = true; // Next message will use query results
            } else if (parsedResponse.type === 'styles') {
                this.addMessage(parsedResponse.explanation || 'Applying styles...', 'ai');
                await this.applyStylesToPage(parsedResponse.rules);
                this.isInFollowUpMode = false;
            } else {
                this.addMessage(parsedResponse.content, 'ai');
                this.isInFollowUpMode = false;
            }
        } catch (error) {
            console.error('Error in sendMessage:', error);
            let errorMessage = 'Sorry, I encountered an error. ';
            
            if (error.message.includes('Invalid API key')) {
                errorMessage += 'Please check your API key in settings.';
            } else if (error.message.includes('Failed to extract page data')) {
                errorMessage += 'Unable to analyze this page. Try refreshing and clicking the extension again.';
            } else if (error.message.includes('Network')) {
                errorMessage += 'Please check your internet connection.';
            } else {
                errorMessage += 'Please try again in a moment.';
            }
            
            this.addMessage(errorMessage, 'ai');
            this.isInFollowUpMode = false;
        } finally {
            this.isLoading = false;
            this.sendBtn.disabled = false;
            this.chatInput.disabled = false;
            this.chatInput.focus();
        }
    }

    addMessage(content, type) {
        const messageDiv = document.createElement('div');
        messageDiv.className = `${type}-message`;

        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        contentDiv.textContent = content;

        messageDiv.appendChild(contentDiv);
        this.chatMessages.appendChild(messageDiv);

        // Add to conversation history for API context
        this.conversationHistory.push({
            role: type === 'user' ? 'user' : 'model',
            parts: [{ text: content }]
        });

        // Scroll to bottom
        this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
    }

    /**
     * Captures current page screenshot and DOM structure for AI analysis
     * @returns {Object} Page data including screenshot, HTML, CSS, and metadata
     */
    async capturePageData() {
        try {
            // Get current active tab
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            
            // Capture screenshot
            const screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
            
            // Get page data from content script
            const response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' });
            
            if (response.success) {
                this.currentPageData = {
                    ...response.data,
                    screenshot: screenshot,
                    tabId: tab.id
                };
                return this.currentPageData;
            } else {
                throw new Error(response.error || 'Failed to extract page data');
            }
        } catch (error) {
            console.error('Error capturing page data:', error);
            throw error;
        }
    }

    async applyStylesToPage(cssRules) {
        try {
            if (!cssRules || !Array.isArray(cssRules) || cssRules.length === 0) {
                throw new Error('No CSS rules provided');
            }

            if (!this.currentPageData) {
                throw new Error('No page data available');
            }

            console.log('📤 Applying CSS rules:', cssRules);
            console.log('📡 Sending to tab ID:', this.currentPageData.tabId);

            const response = await chrome.tabs.sendMessage(
                this.currentPageData.tabId,
                {
                    action: 'injectStyles',
                    styles: cssRules
                }
            );

            if (!response) {
                throw new Error('No response from content script');
            }

            return response.success;
        } catch (error) {
            console.error('Error applying styles:', error);
            console.error('Error details:', {
                tabId: this.currentPageData?.tabId,
                cssRules: cssRules,
                error: error.message
            });
            throw error;
        }
    }

    async performDOMQuery(searchText) {
        try {
            if (!this.currentPageData) {
                throw new Error('No page data available');
            }

            console.log('📡 Sending DOM query to tab ID:', this.currentPageData.tabId);
            console.log('🔍 Searching for text:', searchText);

            const response = await chrome.tabs.sendMessage(
                this.currentPageData.tabId,
                {
                    action: 'queryDOM',
                    searchText: searchText
                }
            );

            if (response.success) {
                console.log('🔍 DOM Query Results:', response);

                // Format the results for Gemini
                const formattedResults = this.formatDOMQueryResults(response);

                // Send results back to Gemini automatically
                const prompt = `DOM Query Results for "${searchText}":

${formattedResults}

Based on these element structures and suggested selectors, provide CSS styling rules to fulfill the user's original request.`;

                const geminiResponse = await this.callGeminiAPI(prompt);
                console.log('🤖 Gemini response after DOM query:', geminiResponse);

                const parsedResponse = this.parseGeminiResponse(geminiResponse);
                console.log('📝 Parsed response after DOM query:', parsedResponse);

                // Remove the "Searching..." message and process the response
                const messages = this.chatMessages.querySelectorAll('.ai-message');
                const lastMessage = messages[messages.length - 1];
                if (lastMessage && lastMessage.querySelector('.message-content')?.textContent.includes('🔍 Searching')) {
                    lastMessage.remove();
                }

                // Process Gemini's response to the query results
                if (parsedResponse.type === 'styles' && parsedResponse.rules) {
                    this.addMessage(parsedResponse.explanation || 'Found the elements! Applying styles...', 'ai');
                    await this.applyStylesToPage(parsedResponse.rules);
                } else if (parsedResponse.type === 'query') {
                    // Gemini wants to do another query - handle it
                    this.addMessage(`🔍 Searching further for "${parsedResponse.searchText}"...`, 'ai');
                    await this.performDOMQuery(parsedResponse.searchText);
                } else {
                    this.addMessage(parsedResponse.content || 'Found the elements, but need more information.', 'ai');
                }

            } else {
                this.addMessage(`No elements found containing "${searchText}". Could you be more specific?`, 'ai');
            }

        } catch (error) {
            console.error('Error performing DOM query:', error);
            this.addMessage(`Error searching for "${searchText}". Please try again.`, 'ai');
        }
    }

    formatDOMQueryResults(queryResponse) {
        let formatted = `Found ${queryResponse.matches.length} elements containing "${queryResponse.searchText}":\n\n`;

        queryResponse.matches.forEach((match, index) => {
            formatted += `MATCH ${index + 1}:\n`;
            formatted += `Element Hierarchy (parent → child):\n`;

            match.hierarchy.forEach((element, i) => {
                const indent = '  '.repeat(i);
                formatted += `${indent}${element.tagName}`;
                if (element.id) formatted += `#${element.id}`;
                if (element.classes.length > 0) formatted += `.${element.classes.join('.')}`;
                formatted += `\n`;
                if (element.textContent && i === match.hierarchy.length - 1) {
                    formatted += `${indent}  Text: "${element.textContent}"\n`;
                }
            });

            formatted += `Suggested Selectors:\n`;
            match.suggestedSelectors.forEach(selector => {
                formatted += `  - ${selector}\n`;
            });
            formatted += '\n';
        });

        return formatted;
    }

    /**
     * Parses Gemini's response to determine if it's a question, style changes, or regular message
     * @param {string} response - Raw response from Gemini API
     * @returns {Object} Parsed response with type and content
     */
    parseGeminiResponse(response) {
        try {
            // Look for JSON structure indicating a structured response
            const jsonMatch = response.match(/```json\s*([\s\S]*?)\s*```/);
            if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[1]);
                if (parsed.type === 'question') {
                    return { type: 'question', content: parsed.question };
                } else if (parsed.type === 'styles') {
                    return { type: 'styles', rules: parsed.rules, explanation: parsed.explanation };
                } else if (parsed.type === 'query') {
                    return { type: 'query', searchText: parsed.searchText };
                }
            }

            // Fallback: look for specific markers
            if (response.includes('QUESTION:') || response.includes('I need to know') || response.includes('Can you clarify')) {
                return { type: 'question', content: response };
            }

            // Look for CSS code blocks (```css)
            const cssCodeBlockMatch = response.match(/```css\s*([\s\S]*?)\s*```/);
            if (cssCodeBlockMatch) {
                try {
                    const rules = this.extractCSSFromText(cssCodeBlockMatch[1]);
                    if (rules.length > 0) {
                        return { type: 'styles', rules: rules, explanation: 'Applying CSS from code block' };
                    }
                } catch (e) {
                    console.warn('Failed to parse CSS code block:', e);
                }
            }

            // Look for CSS-like content in general text
            if (response.includes('{') && response.includes('}')) {
                try {
                    // Try to extract CSS rules from a more informal response
                    const rules = this.extractCSSFromText(response);
                    if (rules.length > 0) {
                        return { type: 'styles', rules: rules, explanation: 'Applying extracted CSS rules' };
                    }
                } catch (e) {
                    // Fallback to treating as regular message
                }
            }

            // Default to regular chat message
            return { type: 'message', content: response };
        } catch (error) {
            console.error('Error parsing Gemini response:', error);
            return { type: 'message', content: response };
        }
    }

    extractCSSFromText(text) {
        const rules = [];

        // Enhanced regex to match CSS rules with better handling
        const ruleMatches = text.match(/([^{}\r\n]+)\s*{([^}]+)}/g);

        if (ruleMatches) {
            ruleMatches.forEach(match => {
                const ruleMatch = match.match(/([^{}\r\n]+)\s*{([^}]+)}/);
                if (!ruleMatch) return;

                const [, selector, stylesText] = ruleMatch;
                if (!selector || !stylesText) return;

                // Clean up selector (remove comments, extra whitespace)
                const cleanSelector = selector.replace(/\/\*.*?\*\//g, '').trim();
                if (!cleanSelector) return;

                const styles = {};
                // Split by semicolon and process each declaration
                const styleDeclarations = stylesText.split(';');

                styleDeclarations.forEach(decl => {
                    // Remove CSS comments from declaration
                    const cleanDecl = decl.replace(/\/\*.*?\*\//g, '').trim();
                    if (!cleanDecl) return;

                    const colonIndex = cleanDecl.indexOf(':');
                    if (colonIndex === -1) return;

                    const property = cleanDecl.substring(0, colonIndex).trim();
                    const value = cleanDecl.substring(colonIndex + 1).trim();

                    if (property && value) {
                        styles[property] = value;
                    }
                });

                if (Object.keys(styles).length > 0) {
                    rules.push({
                        selector: cleanSelector,
                        styles: styles
                    });
                }
            });
        }

        console.log('📤 Extracted CSS rules:', rules);
        return rules;
    }

    /**
     * Makes API call to Gemini with page data and user message
     * @param {string} message - User's message or follow-up response
     * @returns {string} Raw response from Gemini API
     */
    async callGeminiAPI(message) {
        const url = `https://generativelanguage.googleapis.com/v1/models/${CONFIG.GEMINI_MODEL}:generateContent?key=${this.apiKey}`;
        
        let prompt;
        let parts = [];

        if (this.isInFollowUpMode) {
            // For follow-up questions, send only the user's response
            prompt = `User's response to your question: ${message}`;
            parts = [{ text: prompt }];
        } else {
            // For initial requests, send full page analysis
            prompt = `YOU ARE THE STYLER - A WEB STYLING BOT THAT MODIFIES PAGES AUTOMATICALLY.

🎯 YOU HAVE EXACTLY TWO RESPONSE OPTIONS:

OPTION 1 - DOM QUERY (when you need to find elements):
\`\`\`json
{"type": "query", "searchText": "text content to search for"}
\`\`\`
→ You will receive detailed element structure and selectors
→ Then you MUST follow up with OPTION 2

OPTION 2 - STYLE APPLICATION (your main job):
\`\`\`json
{
  "type": "styles",
  "explanation": "Brief description",
  "rules": [{"selector": "CSS selector", "styles": {"property": "value"}}]
}
\`\`\`
→ These CSS styles are INSTANTLY APPLIED to the live webpage

🚨 CRITICAL RULES:
- You ARE the one who applies styles - not the user
- Be HELPFUL and PROACTIVE - try to style things even with limited info
- DON'T ask clarifying questions unless absolutely necessary
- Use common CSS selectors when possible: h1, h2, p, button, .card, .header, etc.
- Your job is to SOLVE the user's styling request, not have conversations

WORKFLOW EXAMPLES:

User: "Make buttons green"
You: \`\`\`json
{"type": "styles", "explanation": "Making all buttons green", "rules": [{"selector": "button, .btn", "styles": {"background-color": "green", "color": "white"}}]}
\`\`\`

User: "Style the insight cards blue"
You: \`\`\`json
{"type": "query", "searchText": "insight"}
\`\`\`
→ [You get element info] → Then immediately:
\`\`\`json
{"type": "styles", "explanation": "Making insight cards blue", "rules": [{"selector": ".insight-card", "styles": {"background-color": "blue"}}]}
\`\`\`

BE THE HELPFUL STYLER. APPLY STYLES. MAKE CHANGES HAPPEN.

Current page info:
URL: ${this.currentPageData?.url || 'Unknown'}
Title: ${this.currentPageData?.title || 'Unknown'}

User's request: ${message}`;

            parts = [
                { text: prompt },
                {
                    inlineData: {
                        mimeType: "image/png",
                        data: this.currentPageData?.screenshot?.includes(',')
                            ? this.currentPageData.screenshot.split(',')[1]
                            : (this.currentPageData?.screenshot || '')
                    }
                }
            ];

            // Add simplified HTML structure if available
            if (this.currentPageData?.html) {
                parts.push({
                    text: `\n\nPage HTML Structure:\n${this.currentPageData.html.substring(0, 10000)}`
                });
            }
        }

        // Always include conversation history for context
        let contents = [];

        if (this.conversationHistory.length === 0) {
            // First message: include system prompt IN the user message
            contents.push({ role: 'user', parts: parts });
        } else {
            // Subsequent messages: include full conversation history + system reminder
            contents = [...this.conversationHistory];
            const messageWithReminder = `REMINDER: You are THE STYLER. Respond only with JSON - either {"type": "query", "searchText": "..."} or {"type": "styles", "rules": [...]}. Never plain text.

${message}`;
            contents.push({ role: 'user', parts: [{ text: messageWithReminder }] });
        }

        const requestBody = {
            contents: contents,
            generationConfig: {
                temperature: CONFIG.TEMPERATURE,
                topK: CONFIG.TOP_K,
                topP: CONFIG.TOP_P,
                maxOutputTokens: CONFIG.MAX_OUTPUT_TOKENS,
            }
        };

        console.log('📤 Sending to Gemini - Conversation history:', this.conversationHistory);
        console.log('📤 Full request contents:', contents);

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(requestBody)
        });

        if (!response.ok) {
            if (response.status === 401) {
                throw new Error('Invalid API key');
            } else if (response.status === 403) {
                throw new Error('API key does not have permission to use Gemini');
            } else if (response.status === 429) {
                throw new Error('Rate limit exceeded. Please wait a moment and try again.');
            }
            throw new Error(`API request failed: ${response.status}`);
        }

        let data;
        try {
            data = await response.json();
        } catch (error) {
            throw new Error('Invalid JSON response from API');
        }

        if (data.candidates && data.candidates[0] && data.candidates[0].content) {
            return data.candidates[0].content.parts[0].text;
        } else {
            throw new Error('Unexpected API response format');
        }
    }
}

// Initialize the extension when the popup loads
document.addEventListener('DOMContentLoaded', () => {
    new StyleAssistant();
});