// Configuration for content script
const CONTENT_CONFIG = {
    INJECTED_STYLE_ID: 'ai-style-assistant-injected',
    MAX_HTML_LENGTH: 50000,
    MAX_CSS_LENGTH: 5000,
    MAX_DOM_DEPTH: 10,
    INDICATOR_DURATION: 3000,
    INDICATOR_FADE_DURATION: 300
};

class PageStyler {
    constructor() {
        this.injectedStyleId = CONTENT_CONFIG.INJECTED_STYLE_ID;
        this.accumulatedStyles = []; // Store all applied styles
        this.setupMessageListener();
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            switch (message.action) {
                case 'extractPageData':
                    this.extractPageData().then(sendResponse);
                    return true; // Keep the message channel open for async response

                case 'injectStyles':
                    this.injectStyles(message.styles);
                    sendResponse({ success: true });
                    return true;

                case 'clearStyles':
                    this.clearAllStyles();
                    sendResponse({ success: true });
                    return true;

                case 'queryDOM':
                    this.queryDOMForText(message.searchText).then(sendResponse);
                    return true;
            }
        });
    }

    /**
     * Extracts page data for AI analysis (HTML structure, CSS, viewport info)
     * @returns {Object} Success/failure response with page data
     */
    async extractPageData() {
        try {
            const pageData = {
                url: window.location.href,
                title: document.title,
                html: this.getRelevantHTML(),
                css: this.getPageStyles(),
                viewport: {
                    width: window.innerWidth,
                    height: window.innerHeight
                }
            };

            return { success: true, data: pageData };
        } catch (error) {
            console.error('Error extracting page data:', error);
            return { success: false, error: error.message };
        }
    }

    getRelevantHTML() {
        // Get a simplified version of the HTML structure focusing on visible elements
        const body = document.body.cloneNode(true);
        
        // Remove script tags and hidden elements
        body.querySelectorAll('script, noscript, style').forEach(el => el.remove());

        // Remove elements with display:none (inline styles)
        body.querySelectorAll('[style*="display: none"], [style*="display:none"]').forEach(el => el.remove());

        // Remove elements hidden via CSS classes or attributes
        body.querySelectorAll('.hidden, [hidden]').forEach(el => el.remove());

        // Remove elements with computed display:none
        body.querySelectorAll('*').forEach(el => {
            const computedStyle = window.getComputedStyle(el);
            if (computedStyle.display === 'none' || computedStyle.visibility === 'hidden') {
                el.remove();
            }
        });

        // Simplify by removing most attributes except classes and ids
        this.simplifyElement(body);

        // Limit depth to avoid overwhelming Gemini
        this.limitDepth(body, 0, CONTENT_CONFIG.MAX_DOM_DEPTH);

        return body.outerHTML.substring(0, CONTENT_CONFIG.MAX_HTML_LENGTH); // Limit size
    }

    simplifyElement(element) {
        if (element.nodeType !== Node.ELEMENT_NODE) return;

        // Keep only essential attributes
        const keepAttrs = ['class', 'id', 'src', 'href', 'alt', 'title'];
        const attrs = Array.from(element.attributes);
        
        attrs.forEach(attr => {
            if (!keepAttrs.includes(attr.name)) {
                element.removeAttribute(attr.name);
            }
        });

        // Recursively process children
        Array.from(element.children).forEach(child => {
            this.simplifyElement(child);
        });
    }

    limitDepth(element, currentDepth, maxDepth) {
        if (currentDepth >= maxDepth) {
            // Remove children instead of corrupting innerHTML
            while (element.firstChild) {
                element.removeChild(element.firstChild);
            }
            element.appendChild(document.createComment('Content truncated for brevity'));
            return;
        }

        Array.from(element.children).forEach(child => {
            this.limitDepth(child, currentDepth + 1, maxDepth);
        });
    }

    getPageStyles() {
        const styles = [];
        
        // Get external stylesheets
        Array.from(document.styleSheets).forEach(sheet => {
            try {
                if (sheet.href && !sheet.href.includes('extension')) {
                    styles.push({
                        type: 'external',
                        href: sheet.href
                    });
                }
            } catch (e) {
                // Cross-origin stylesheets might not be accessible
            }
        });

        // Get inline styles from style tags
        Array.from(document.querySelectorAll('style')).forEach(style => {
            if (style.textContent && !style.textContent.includes('ai-style-assistant')) {
                styles.push({
                    type: 'inline',
                    content: style.textContent.substring(0, CONTENT_CONFIG.MAX_CSS_LENGTH)
                });
            }
        });

        return styles;
    }

    /**
     * Injects AI-generated CSS rules into the page, accumulating with previous styles
     * @param {Array} cssRules - Array of CSS rule objects with selector and styles
     */
    injectStyles(cssRules) {
        // Add new rules to accumulated styles
        this.accumulatedStyles.push(...cssRules);

        // Remove existing style element
        this.clearInjectedStyles();

        // Create new style element with ALL accumulated styles
        const styleElement = document.createElement('style');
        styleElement.id = this.injectedStyleId;
        styleElement.setAttribute('data-source', 'ai-style-assistant');

        let cssContent = '/* AI Style Assistant Accumulated Styles */\n';

        // Apply all accumulated styles
        this.accumulatedStyles.forEach(rule => {
            cssContent += `${rule.selector} {\n`;
            Object.entries(rule.styles).forEach(([property, value]) => {
                cssContent += `  ${property}: ${value} !important;\n`;
            });
            cssContent += '}\n\n';
        });

        styleElement.textContent = cssContent;
        document.head.appendChild(styleElement);

        // Debug: Log what we just injected
        console.log('🎨 AI Style Assistant injected CSS:', cssContent);
        console.log('📚 Total accumulated styles:', this.accumulatedStyles.length, 'rules');

        // Add visual indicator that styles were applied
        this.showStyleAppliedIndicator();
    }

    clearInjectedStyles() {
        const existingStyle = document.getElementById(this.injectedStyleId);
        if (existingStyle) {
            existingStyle.remove();
        }
    }

    clearAllStyles() {
        // Clear the DOM element
        this.clearInjectedStyles();
        // Clear the accumulated styles array
        this.accumulatedStyles = [];
        console.log('🧹 Cleared all accumulated AI styles');
    }

    /**
     * Query DOM for elements containing specific text and return their structure
     * @param {string} searchText - Text to search for in elements
     * @returns {Object} Results with matching elements and their parent hierarchy
     */
    async queryDOMForText(searchText) {
        try {
            const results = [];
            const searchLower = searchText.toLowerCase();

            // Find all elements containing the search text
            const allElements = document.querySelectorAll('*');

            allElements.forEach(element => {
                // Check if element contains the search text (case-insensitive)
                const textContent = element.textContent?.toLowerCase() || '';
                const innerHTML = element.innerHTML?.toLowerCase() || '';

                // Only match if this element directly contains the text (not just inherited from children)
                if (textContent.includes(searchLower)) {
                    // Check if any child element already contains this text to avoid duplicates
                    const childrenWithText = Array.from(element.children).some(child =>
                        child.textContent?.toLowerCase().includes(searchLower)
                    );

                    // If no children contain this text, or this is a leaf element, include it
                    if (!childrenWithText || element.children.length === 0) {
                        const elementInfo = this.getElementWithParents(element);
                        results.push(elementInfo);
                    }
                }
            });

            console.log(`🔍 DOM Query for "${searchText}": found ${results.length} matches`);
            return {
                success: true,
                searchText: searchText,
                matches: results.slice(0, 10) // Limit to first 10 matches
            };
        } catch (error) {
            console.error('Error querying DOM:', error);
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * Get element information including full parent hierarchy
     * @param {Element} element - DOM element to analyze
     * @returns {Object} Element info with parent chain
     */
    getElementWithParents(element) {
        const parents = [];
        let current = element;

        // Walk up the parent chain to body
        while (current && current.tagName !== 'BODY') {
            const elementInfo = {
                tagName: current.tagName.toLowerCase(),
                classes: Array.from(current.classList),
                id: current.id || null,
                textContent: current.textContent?.substring(0, 100) + (current.textContent?.length > 100 ? '...' : ''),
                attributes: this.getRelevantAttributes(current)
            };

            parents.unshift(elementInfo); // Add to beginning to maintain hierarchy order
            current = current.parentElement;
        }

        return {
            hierarchy: parents,
            suggestedSelectors: this.generateSelectors(element)
        };
    }

    /**
     * Get relevant attributes for an element (excluding common irrelevant ones)
     */
    getRelevantAttributes(element) {
        const relevantAttrs = {};
        const skipAttrs = ['style', 'onclick', 'onload', 'data-reactid', 'data-react-checksum'];

        Array.from(element.attributes).forEach(attr => {
            if (!skipAttrs.includes(attr.name) && !attr.name.startsWith('aria-')) {
                relevantAttrs[attr.name] = attr.value;
            }
        });

        return relevantAttrs;
    }

    /**
     * Generate possible CSS selectors for an element
     */
    generateSelectors(element) {
        const selectors = [];

        // ID selector (most specific)
        if (element.id) {
            selectors.push(`#${element.id}`);
        }

        // Class selectors
        if (element.classList.length > 0) {
            selectors.push(`.${Array.from(element.classList).join('.')}`);
            // Individual classes
            element.classList.forEach(className => {
                selectors.push(`.${className}`);
            });
        }

        // Tag selector
        selectors.push(element.tagName.toLowerCase());

        // Combined parent + child selectors
        if (element.parentElement) {
            const parentClass = element.parentElement.classList[0];
            if (parentClass) {
                selectors.push(`.${parentClass} ${element.tagName.toLowerCase()}`);
                if (element.classList.length > 0) {
                    selectors.push(`.${parentClass} .${element.classList[0]}`);
                }
            }
        }

        return selectors.slice(0, 5); // Return top 5 most useful selectors
    }

    showStyleAppliedIndicator() {
        // Remove any existing indicator
        const existingIndicator = document.getElementById('ai-style-indicator');
        if (existingIndicator) {
            existingIndicator.remove();
        }

        // Create temporary indicator
        const indicator = document.createElement('div');
        indicator.id = 'ai-style-indicator';
        indicator.textContent = '✨ AI styles applied';
        indicator.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #4285f4;
            color: white;
            padding: 8px 12px;
            border-radius: 4px;
            font-family: Arial, sans-serif;
            font-size: 12px;
            z-index: 10000;
            box-shadow: 0 2px 8px rgba(0,0,0,0.2);
            transition: opacity 0.3s;
        `;

        document.body.appendChild(indicator);

        // Remove after specified duration
        setTimeout(() => {
            if (indicator.parentNode) {
                indicator.style.opacity = '0';
                setTimeout(() => {
                    if (indicator.parentNode) {
                        indicator.remove();
                    }
                }, CONTENT_CONFIG.INDICATOR_FADE_DURATION);
            }
        }, CONTENT_CONFIG.INDICATOR_DURATION);
    }
}

// Initialize when the content script loads
if (typeof window !== 'undefined' && window.document) {
    console.log('🎨 AI Style Assistant content script loaded');
    new PageStyler();
} else {
    console.error('❌ AI Style Assistant content script failed to load');
}