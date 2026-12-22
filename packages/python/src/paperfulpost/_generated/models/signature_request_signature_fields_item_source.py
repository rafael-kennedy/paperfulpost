from enum import Enum

class SignatureRequestSignatureFieldsItemSource(str, Enum):
    ANCHOR = "anchor"
    APPENDED = "appended"
    RECT = "rect"
    TAG = "tag"

    def __str__(self) -> str:
        return str(self.value)
