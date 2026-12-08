"use client";

// Filter controls that apply themselves as soon as they change, so list
// pages need no separate "Apply" click. They live inside a plain GET form,
// which still works (with the search button) if scripts are off.
export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

export function AutoSubmitCheckbox(props: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  return <input type="checkbox" {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
