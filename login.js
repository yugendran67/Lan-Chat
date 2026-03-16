function goToChat() {
  const name = document.getElementById("username").value.trim();

  if (!name) {
    alert("Please enter your name");
    return;
  }

  // Store name
  localStorage.setItem("lan_username", name);

  // Go to chat page
  window.location.href = "chat.html";
}
