
# AI-ish Smart Scraper Agent

A powerful web scraping tool that intelligently extracts content from web pages using modern rendering and parsing techniques.

## Overview

The AI-ish Smart Scraper Agent is designed to handle modern web applications, including Single Page Applications (SPAs) and JavaScript-heavy sites. It uses Playwright with Chromium for rendering and Mozilla Readability for content extraction, with intelligent fallback mechanisms.

## Features

- **Smart Rendering**: Uses Playwright (Chromium) by default to handle JavaScript and SPAs
- **Fallback Support**: Raw fetch mode available with `--no-js` flag
- **Content Extraction**:
    - Mozilla Readability for main content extraction
    - Heuristic fallback when Readability fails
- **Rich Data Parsing**:
    - JSON-LD structured data
    - Meta tags and OpenGraph data
    - Twitter card information
    - Tables and lists
    - Links and images
    - Email addresses and phone numbers
- **Robots.txt Support**: Optional robots.txt compliance
- **Mobile Simulation**: Mobile user agent option
- **Depth Control**: Configurable crawling depth

## Usage

bash node agent-scraper.mjs [options]


### Required Parameters

- `<url>` - The URL to scrape

### Optional Parameters

- `--timeout=30000` - Request timeout in milliseconds (default: 30000)
- `--mobile` - Use mobile user agent for scraping
- `--no-js` - Disable JavaScript rendering, use raw fetch instead
- `--maxDepth=0` - Maximum crawling depth (default: 0)
- `--respect-robots` - Check and respect robots.txt rules

### Examples

```bash
# Basic usage
node agent-scraper.mjs https://example.com

# Mobile scraping with custom timeout
node agent-scraper.mjs https://example.com --mobile --timeout=45000

# No JavaScript rendering
node agent-scraper.mjs https://example.com --no-js

# Respect robots.txt with depth control
node agent-scraper.mjs https://example.com --respect-robots --maxDepth=2
```

## Output
The scraper outputs structured JSON data to stdout, containing:
- Main content (extracted via Readability)
- Metadata (title, description, keywords)
- Structured data (JSON-LD)
- Social media tags (OpenGraph, Twitter cards)
- Links, images, tables, and lists
- Contact information (emails, phone numbers)

## Technical Details
### Rendering Engine
- **Default**: Playwright with Chromium browser
- **Fallback**: Raw HTTP fetch when `--no-js` is specified

### Content Extraction
- **Primary**: Mozilla Readability algorithm
- **Fallback**: Custom heuristic-based extraction

### Data Sources
The scraper extracts data from multiple sources:
- HTML content and structure
- Meta tags and document head
- JSON-LD structured data
- OpenGraph and Twitter card metadata
- Embedded links, images, and media

## Requirements
- Node.js
- Required packages:
    - playwright
    - @mozilla/readability
    - cheerio
    - jsdom
    - undici
    - robots-parser

## Installation

npm install playwright @mozilla/readability cheerio jsdom undici robots-parser

## Notes
- The tool is optimized for modern web applications and JavaScript-heavy sites
- Respects rate limiting and can be configured to follow robots.txt
- Output is structured JSON suitable for further processing or analysis
- Mobile simulation helps extract mobile-optimized content when needed


This markdown file provides comprehensive documentation for your AI-ish Smart Scraper Agent, including usage examples, feature descriptions, and technical details. The documentation is structured to be helpful for both new users and those who need reference information.
