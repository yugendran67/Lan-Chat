import asyncio
import websockets
import json
import os
import socket
import threading
from http.server import SimpleHTTPRequestHandler, HTTPServer
from socketserver import TCPServer
from datetime import datetime
import cgi

# ===============================
# CONFIG
# ===============================
WS_PORT = 8001
HTTP_PORT = 8000
UPLOAD_FOLDER = "uploads"

os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# Get server's local IP address automatically
def get_local_ip():
    import subprocess
    try:
        # Run ipconfig and parse the output
        result = subprocess.run(['ipconfig'], capture_output=True, text=True)
        output = result.stdout
        
        # Look for IPv4 addresses that are likely to work for LAN
        import re
        # Find all IPv4 addresses
        ips = re.findall(r'IPv4 Address[\.\s]*:\s*([\d.]+)', output)
        
        # Filter out localhost and prefer 192.168.x.x addresses
        for ip in ips:
            if ip.startswith('192.168.') and not ip.endswith('.1'):
                return ip
        for ip in ips:
            if ip.startswith('192.168.'):
                return ip
        for ip in ips:
            if not ip.startswith('127.'):
                return ip
        
        # Fallback to socket method
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "0.0.0.0"

SERVER_IP = get_local_ip()
print(f"Detected server IP: {SERVER_IP}")

# User storage with metadata
clients = {}  # {websocket: {"username": str, "avatar": int, "connected_at": datetime}}
online_users = {}  # Track online users

# ===============================
# WEBSOCKET HANDLER
# ===============================
async def chat_handler(websocket):
    client_info = None
    
    try:
        async for message in websocket:
            data = json.loads(message)
            msg_type = data.get("type", "text")
            
            # ---------- JOIN ----------
            if msg_type == "join":
                client_info = {
                    "username": data["username"],
                    "avatar": data.get("avatar", 0),
                    "connected_at": datetime.now()
                }
                clients[websocket] = client_info
                online_users[websocket] = client_info
                
                print(f"User joined: {client_info['username']}")
                
                # Broadcast to all other clients
                await broadcast_to_others(websocket, {
                    "type": "user_joined",
                    "username": data["username"],
                    "avatar": data.get("avatar", 0)
                })
                
                # Send current users list to new user
                users_list = [
                    {"username": info["username"], "avatar": info["avatar"]}
                    for ws, info in online_users.items() if ws != websocket
                ]
                await websocket.send(json.dumps({
                    "type": "users_list",
                    "users": users_list
                }))
                
                # Notify others of updated count
                await broadcast_user_count()

            # ---------- TEXT ----------
            elif msg_type == "text":
                await broadcast_to_others(websocket, {
                    "type": "text",
                    "username": clients.get(websocket, {}).get("username", "Unknown"),
                    "message": data["message"],
                    "avatar": clients.get(websocket, {}).get("avatar", 0)
                })

            # ---------- FILE INFO (from HTTP upload) ----------
            elif msg_type == "file_info":
                filename = data["filename"]
                file_url = data["url"]
                
                print(f"File shared: {filename}")
                
                # Broadcast file info to others
                await broadcast_to_others(websocket, {
                    "type": "file",
                    "filename": filename,
                    "url": file_url,
                    "username": clients.get(websocket, {}).get("username", "Unknown"),
                    "avatar": clients.get(websocket, {}).get("avatar", 0),
                    "size": data.get("size", 0)
                })

            # ---------- VOICE MESSAGE ----------
            elif msg_type == "voice":
                filename = data["filename"]
                file_url = data["url"]
                
                print(f"Voice message: {filename}")
                
                # Broadcast voice message to others
                await broadcast_to_others(websocket, {
                    "type": "voice",
                    "filename": filename,
                    "url": file_url,
                    "username": clients.get(websocket, {}).get("username", "Unknown"),
                    "avatar": clients.get(websocket, {}).get("avatar", 0),
                    "duration": data.get("duration", 0)
                })

            # ---------- NAME CHANGE ----------
            elif msg_type == "name_change":
                old_name = data["oldUsername"]
                new_name = data["newUsername"]
                
                # Update client info
                if websocket in clients:
                    clients[websocket]["username"] = new_name
                if websocket in online_users:
                    online_users[websocket]["username"] = new_name
                
                print(f"Name change: {old_name} -> {new_name}")
                
                # Broadcast name change
                await broadcast_to_all({
                    "type": "name_changed",
                    "oldUsername": old_name,
                    "newUsername": new_name
                })

            # ---------- LEAVE ----------
            elif msg_type == "leave":
                username = clients.get(websocket, {}).get("username", "Unknown")
                await handle_disconnect(websocket, username)
                return

            # ---------- PING/PONG ----------
            elif msg_type == "ping":
                await websocket.send(json.dumps({"type": "pong"}))

    except websockets.exceptions.ConnectionClosed:
        pass
    except Exception as e:
        print(f"Error: {e}")
    finally:
        username = clients.get(websocket, {}).get("username", "Unknown")
        await handle_disconnect(websocket, username)

async def handle_disconnect(websocket, username):
    """Handle client disconnection"""
    if websocket in clients:
        del clients[websocket]
    if websocket in online_users:
        del online_users[websocket]
    
    print(f"User disconnected: {username}")
    
    # Notify others
    await broadcast_to_all({
        "type": "user_left",
        "username": username
    })
    
    await broadcast_user_count()

async def broadcast_to_others(sender_websocket, message):
    """Send message to all clients except sender"""
    message_str = json.dumps(message)
    for client in clients:
        if client != sender_websocket:
            try:
                await client.send(message_str)
            except:
                pass

async def broadcast_to_all(message):
    """Send message to all connected clients"""
    message_str = json.dumps(message)
    for client in clients:
        try:
            await client.send(message_str)
        except:
            pass

async def broadcast_user_count():
    """Broadcast online user count to all clients"""
    count = len(online_users)
    await broadcast_to_all({
        "type": "user_count",
        "count": count
    })

# ===============================
# HTTP SERVER
# ===============================
class CHATHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=os.getcwd(), **kwargs)
    
    def do_POST(self):
        """Handle file uploads via POST"""
        if self.path.startswith('/upload'):
            try:
                # Use cgi module for proper multipart parsing
                content_type = self.headers.get('Content-Type', '')
                if 'multipart/form-data' in content_type:
                    form = cgi.FieldStorage(
                        fp=self.rfile,
                        headers=self.headers,
                        environ={'REQUEST_METHOD': 'POST',
                                'CONTENT_TYPE': content_type}
                    )
                    
                    if 'file' in form:
                        file_item = form['file']
                        filename = os.path.basename(file_item.filename)
                        file_data = file_item.file.read()
                        
                        # Save the file
                        file_path = os.path.join(UPLOAD_FOLDER, filename)
                        with open(file_path, "wb") as f:
                            f.write(file_data)
                        
                        print(f"File uploaded: {filename} ({len(file_data)} bytes)")
                        
                        # Send success response with file URL
                        response = json.dumps({
                            "success": True,
                            "filename": filename,
                            "url": f"http://{SERVER_IP}:{HTTP_PORT}/uploads/{filename}"
                        })
                        
                        self.send_response(200)
                        self.send_header('Content-Type', 'application/json')
                        self.send_header('Content-Length', len(response))
                        self.end_headers()
                        self.wfile.write(response.encode())
                    else:
                        self.send_error(400, 'No file field found')
                else:
                    self.send_error(400, 'Content-Type must be multipart/form-data')
                    
            except Exception as e:
                print(f"Upload error: {e}")
                self.send_error(500, str(e))
        else:
            self.send_error(404, 'Not found')
    
    def end_headers(self):
        # Add CORS headers
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        SimpleHTTPRequestHandler.end_headers(self)
    
    def do_OPTIONS(self):
        """Handle CORS preflight requests"""
        self.send_response(200)
        self.end_headers()

def start_http_server():
    # Allow port reuse
    TCPServer.allow_reuse_address = True
    
    try:
        # Create server socket (no SSL)
        server_address = ('0.0.0.0', HTTP_PORT)
        httpd = TCPServer(server_address, CHATHandler)
        
        print(f"HTTP server running on port {HTTP_PORT}")
        print(f"Upload URL: http://{SERVER_IP}:{HTTP_PORT}/upload")
        print(f"Files served from: http://{SERVER_IP}:{HTTP_PORT}/uploads/")
        httpd.serve_forever()
    except Exception as e:
        print(f"HTTP Server Error: {e}")

# ===============================
# MAIN
# ===============================
def main():
    print("Starting LAN Chat Server...")
    print(f"WebSocket port: {WS_PORT}")
    print(f"HTTP port: {HTTP_PORT}")
    print("-" * 40)
    
    # Start HTTP server in background
    threading.Thread(target=start_http_server, daemon=True).start()
    
    # Start WebSocket server
    asyncio.run(websocket_main())

async def websocket_main():
    async with websockets.serve(
        chat_handler,
        "0.0.0.0",
        WS_PORT,
        max_size=None,
        ping_interval=20,
        ping_timeout=10,
        close_timeout=10
    ) as server:
        print(f"WebSocket server ready on port {WS_PORT}")
        await asyncio.Future()  # Run forever

if __name__ == "__main__":
    main()
