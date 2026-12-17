from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_signature_fields_item_kind import SignatureRequestSignatureFieldsItemKind
from ..models.signature_request_signature_fields_item_source import SignatureRequestSignatureFieldsItemSource
from typing import cast






T = TypeVar("T", bound="SignatureRequestSignatureFieldsItem")



@_attrs_define
class SignatureRequestSignatureFieldsItem:
    """ 
        Attributes:
            page (int):
            x (float):
            y (float):
            width (float):
            height (float):
            kind (SignatureRequestSignatureFieldsItemKind):
            source (SignatureRequestSignatureFieldsItemSource):
            label (None | str):
     """

    page: int
    x: float
    y: float
    width: float
    height: float
    kind: SignatureRequestSignatureFieldsItemKind
    source: SignatureRequestSignatureFieldsItemSource
    label: None | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        page = self.page

        x = self.x

        y = self.y

        width = self.width

        height = self.height

        kind = self.kind.value

        source = self.source.value

        label: None | str
        label = self.label


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "page": page,
            "x": x,
            "y": y,
            "width": width,
            "height": height,
            "kind": kind,
            "source": source,
            "label": label,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        page = d.pop("page")

        x = d.pop("x")

        y = d.pop("y")

        width = d.pop("width")

        height = d.pop("height")

        kind = SignatureRequestSignatureFieldsItemKind(d.pop("kind"))




        source = SignatureRequestSignatureFieldsItemSource(d.pop("source"))




        def _parse_label(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        label = _parse_label(d.pop("label"))


        signature_request_signature_fields_item = cls(
            page=page,
            x=x,
            y=y,
            width=width,
            height=height,
            kind=kind,
            source=source,
            label=label,
        )


        signature_request_signature_fields_item.additional_properties = d
        return signature_request_signature_fields_item

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
