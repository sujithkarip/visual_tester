from scapy.all import IP, TCP, sr1, ICMP
import time
import socket
from urllib.parse import urlparse
import sys

def get_domain_ip(url):
    try:
        parsed = urlparse(url)
        domain = parsed.netloc or parsed.path
        # Remove port if present
        if ':' in domain:
            domain = domain.split(':')[0]
        return domain, socket.gethostbyname(domain)
    except Exception as e:
        return None, None

def check_server_health(url):
    """
    Uses Scapy to perform a lower-level network check (TCP SYN Ping).
    Returns latency and TTL.
    """
    domain, target_ip = get_domain_ip(url)
    if not target_ip:
        return {"error": "Could not resolve domain"}

    print(f"[*] Probing {domain} ({target_ip}) with Scapy...")
    
    # TCP SYN Scan on port 80 or 443
    port = 443 if url.startswith('https') else 80
    
    start_time = time.time()
    packet = IP(dst=target_ip)/TCP(dport=port, flags="S")
    
    try:
        # Retry logic handled by scapy 'retry' or custom loop if needed
        response = sr1(packet, timeout=2, verbose=0)
        end_time = time.time()
        
        if response:
            latency = (end_time - start_time) * 1000 # ms
            ttl = response.ttl
            return {
                "ip": target_ip,
                "latency_ms": round(latency, 2),
                "ttl": ttl,
                "status": "Alive (Scapy)"
            }
        else:
            return {
                "ip": target_ip,
                "status": "No Response (Filtered/Down)",
                "latency_ms": None
            }
    except Exception as e:
        # Fallback to standard socket if ANY error occurs that looks like permission/scapy issue
        error_msg = str(e)
        if "Permission" in error_msg or "bpf" in error_msg.lower() or "Operation not permitted" in error_msg:
            print(f"    (Switching to standard socket check due to permission restriction)")
            return standard_socket_check(domain, target_ip, port)
        return {"error": error_msg}

def standard_socket_check(domain, ip, port):
    """Fallback method using standard non-privileged sockets"""
    try:
        start = time.time()
        sock = socket.create_connection((domain, port), timeout=3)
        end = time.time()
        sock.close()
        
        latency = (end - start) * 1000
        return {
            "ip": ip,
            "latency_ms": round(latency, 2),
            "ttl": "N/A (No Root)",
            "status": "Alive (Socket)",
            "note": "Used fallback method (run with sudo for detailed network stats)"
        }
    except Exception as e:
        return {
            "ip": ip,
            "status": "Down/Unreachable",
            "error": str(e)
        }
