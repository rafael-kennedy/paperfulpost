from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_field_anchor_kind import SignatureFieldAnchorKind
from ..types import UNSET, Unset
from typing import cast






T = TypeVar("T", bound="SignatureFieldAnchor")



@_attrs_define
class SignatureFieldAnchor:
    """ Text to find in the PDF. Every occurrence gets a field (180 by 36 points to sign, 108 by 24 for a date) that starts
    at the end of the text on its baseline, moved by offset_x and offset_y and kept on the page. Text not found fails
    with signature_field_not_found.

        Attributes:
            anchor (str):
            offset_x (float | str | Unset):  Default: 0.0.
            offset_y (float | str | Unset):  Default: 0.0.
            kind (SignatureFieldAnchorKind | Unset):  Default: SignatureFieldAnchorKind.SIGN.
            label (str | Unset):
     """

    anchor: str
    offset_x: float | str | Unset = 0.0
    offset_y: float | str | Unset = 0.0
    kind: SignatureFieldAnchorKind | Unset = SignatureFieldAnchorKind.SIGN
    label: str | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        anchor = self.anchor

        offset_x: float | str | Unset
        if isinstance(self.offset_x, Unset):
            offset_x = UNSET
        else:
            offset_x = self.offset_x

        offset_y: float | str | Unset
        if isinstance(self.offset_y, Unset):
            offset_y = UNSET
        else:
            offset_y = self.offset_y

        kind: str | Unset = UNSET
        if not isinstance(self.kind, Unset):
            kind = self.kind.value


        label = self.label


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "anchor": anchor,
        })
        if offset_x is not UNSET:
            field_dict["offset_x"] = offset_x
        if offset_y is not UNSET:
            field_dict["offset_y"] = offset_y
        if kind is not UNSET:
            field_dict["kind"] = kind
        if label is not UNSET:
            field_dict["label"] = label

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        anchor = d.pop("anchor")

        def _parse_offset_x(data: object) -> float | str | Unset:
            if isinstance(data, Unset):
                return data
            return cast(float | str | Unset, data)

        offset_x = _parse_offset_x(d.pop("offset_x", UNSET))


        def _parse_offset_y(data: object) -> float | str | Unset:
            if isinstance(data, Unset):
                return data
            return cast(float | str | Unset, data)

        offset_y = _parse_offset_y(d.pop("offset_y", UNSET))


        _kind = d.pop("kind", UNSET)
        kind: SignatureFieldAnchorKind | Unset
        if isinstance(_kind,  Unset):
            kind = UNSET
        else:
            kind = SignatureFieldAnchorKind(_kind)




        label = d.pop("label", UNSET)

        signature_field_anchor = cls(
            anchor=anchor,
            offset_x=offset_x,
            offset_y=offset_y,
            kind=kind,
            label=label,
        )


        signature_field_anchor.additional_properties = d
        return signature_field_anchor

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
