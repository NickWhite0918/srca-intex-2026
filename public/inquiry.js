const type = document.querySelector('#inquiry-type');
function updateRequired() {
  document.querySelector('#giving-range').required = ['donor', 'funder'].includes(type.value);
  document.querySelector('#university-program').required = type.value === 'university';
}
type.addEventListener('change', updateRequired);
updateRequired();
