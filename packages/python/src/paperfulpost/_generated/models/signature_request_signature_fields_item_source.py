from enum import StrEnum

class SignatureRequestSignatureFieldsItemSource(StrEnum):
    ANCHOR = "anchor"
    APPENDED = "appended"
    RECT = "rect"
    TAG = "tag"

    def __str__(self) -> str:
        return str(self.value)
