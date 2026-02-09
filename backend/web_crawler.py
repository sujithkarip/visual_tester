from playwright.async_api import async_playwright
import os
import time
from datetime import datetime
import asyncio

class WebAuditor:
    def __init__(self, output_dir="results"):
        self.output_dir = output_dir
        self.screenshots_dir = os.path.join(output_dir, "screenshots")
        os.makedirs(self.screenshots_dir, exist_ok=True)

    async def audit_url(self, url):
        """
        Visits the URL, takes a full page screenshot, and collects SEO metrics.
        """
        print(f"[*] Auditing {url} with Playwright...")
        
        async with async_playwright() as p:
            # Launch browser - we can make this configurable
            browser = await p.chromium.launch(headless=True)
            context = await browser.new_context(
                viewport={'width': 1920, 'height': 1080},
                user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            )
            page = await context.new_page()
            
            result = {
                "url": url,
                "timestamp": datetime.now().isoformat(),
                "status_code": None,
                "title": None,
                "load_time_ms": None,
                "screenshot_path": None,
                "error": None
            }

            try:
                start_time = time.time()
                response = await page.goto(url, wait_until="networkidle", timeout=30000)
                end_time = time.time()
                
                result["load_time_ms"] = round((end_time - start_time) * 1000, 2)
                
                if response:
                    result["status_code"] = response.status
                
                # Get page metadata
                result["title"] = await page.title()
                
                # Basic SEO checks
                h1_count = await page.locator("h1").count()
                meta_desc_loc = page.locator('meta[name="description"]')
                meta_desc = await meta_desc_loc.get_attribute("content") if await meta_desc_loc.count() > 0 else "Missing"
                
                result["h1_count"] = h1_count
                result["meta_description"] = meta_desc
                
                # Screenshot
                safe_filename = url.replace("https://", "").replace("http://", "").replace("/", "_").replace(":", "") + ".png"
                screenshot_path = os.path.join(self.screenshots_dir, safe_filename)
                
                # Scroll to confirm lazy loaded elements - Smooth Scroll
                print(f"    ...Performing smooth scroll on {url}")
                total_height = await page.evaluate("document.body.scrollHeight")
                viewport_height = page.viewport_size['height']
                current_scroll = 0
                
                # Scroll down in chunks
                while current_scroll < total_height:
                    current_scroll += viewport_height
                    scroll_to = current_scroll
                    await page.evaluate(f"window.scrollTo(0, {scroll_to})")
                    
                    # Wait for elements to load/animate
                    await asyncio.sleep(0.5) 
                    
                    # Update total height in case the page grew (infinite scroll)
                    new_height = await page.evaluate("document.body.scrollHeight")
                    if new_height > total_height:
                        total_height = new_height
                
                # Wait before scrolling back up
                await asyncio.sleep(1)
                
                # Scroll back to top
                await page.evaluate("window.scrollTo(0, 0)")
                # Wait for fixed headers to settle
                await asyncio.sleep(1.5)
                
                await page.screenshot(path=screenshot_path, full_page=True)
                result["screenshot_path"] = screenshot_path
                
            except Exception as e:
                result["error"] = str(e)
                print(f"[!] Error processing {url}: {e}")
            finally:
                await browser.close()
                
            return result
