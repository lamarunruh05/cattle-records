// The contact address shown on the privacy, terms and delete-account pages.
// Set it once here, for example "farmapp@example.com".
const CONTACT_EMAIL="";
document.querySelectorAll(".contact").forEach(el=>{
  if(!CONTACT_EMAIL){el.textContent="the developer email on the Cattle Records page in Google Play";return}
  const link=document.createElement("a");
  link.href=`mailto:${CONTACT_EMAIL}`;link.textContent=CONTACT_EMAIL;
  el.replaceWith(link);
});
