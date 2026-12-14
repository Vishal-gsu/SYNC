import os, re

def replace_in_file(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    original = content
    
    # Replacement string
    rep = r"`${process.env.NEXT_PUBLIC_API_BASE_URL || '/sync/api'}/\1`"

    # Replace backticks
    content = re.sub(r"`/sync/api/([^`]*?)`", rep, content)
    # Replace double quotes
    content = re.sub(r'"/sync/api/([^"]*?)"', rep, content)
    # Replace single quotes
    content = re.sub(r"'/sync/api/([^']*?)'", rep, content)

    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        print(f"Updated {filepath}")

for root, _, files in os.walk('src'):
    for f in files:
        if f.endswith(('.ts', '.tsx')):
            replace_in_file(os.path.join(root, f))
