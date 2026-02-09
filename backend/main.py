import argparse
import pandas as pd
from network_utils import check_server_health
from web_crawler import WebAuditor
import os
from termcolor import colored

def main():
    parser = argparse.ArgumentParser(description="Advanced SEO & Network Auditor (Better than ScreamingFrog)")
    parser.add_argument("urls", nargs='+', help="List of URLs to test")
    parser.add_argument("--output", default="audit_report.csv", help="Output CSV file name")
    
    args = parser.parse_args()
    
    # Normalize URLs
    urls = []
    for u in args.urls:
        if not u.startswith("http"):
            urls.append(f"https://{u}")
        else:
            urls.append(u)
            
    results = []
    auditor = WebAuditor()
    
    print(colored(f"Starting audit for {len(urls)} URLs...", "cyan", attrs=["bold"]))
    
    for url in urls:
        print(colored(f"\n--- Processing {url} ---", "yellow"))
        
        # 1. Network Layer Check (Scapy)
        # Note: Scapy usage might require sudo. We log if it fails.
        net_stats = check_server_health(url)
        if "error" in net_stats and "Permission" in net_stats["error"]:
             print(colored("[!] " + net_stats["error"], "red"))
             print(colored("Tip: Run with 'sudo python3 main.py ...' for network layer analysis.", "white"))
        
        # 2. Application Layer Check (Playwright)
        web_stats = auditor.audit_url(url)
        
        # Merge data
        combined = {**web_stats, **{"network_" + k: v for k, v in net_stats.items()}}
        results.append(combined)
        
        print(colored("Done.", "green"))

    # Generate Report
    df = pd.DataFrame(results)
    
    # Reorder columns for readability if possible
    # Reorder columns for readability if possible
    preferred_cols = ["url", "status_code", "title", "load_time_ms", "network_latency_ms", "screenshot_path", "error"]
    # Only include preferred cols that actually exist in the data
    existing_preferred = [c for c in preferred_cols if c in df.columns]
    cols = existing_preferred + [c for c in df.columns if c not in preferred_cols]
    df = df[cols]
    
    output_path = os.path.join(auditor.output_dir, args.output)
    df.to_csv(output_path, index=False)
    
    print(colored(f"\nAudit Complete! Report saved to: {output_path}", "green", attrs=["bold"]))
    print(f"Screenshots saved in: {auditor.screenshots_dir}")

if __name__ == "__main__":
    main()
